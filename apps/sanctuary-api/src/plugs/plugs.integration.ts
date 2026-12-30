import { edloveUuidV8ProfileV1AccountVector } from '@repo/core/logic/schemas/edloveUuidV8ProfileV1Vectors';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dispatchDueEffects } from '../operations/dispatcher';
import { OperationStore } from '../operations/store';
import { createInboundVerifier, signInbound } from './inbound';
import { demoTextModel, textModelEffect, webhookEffect } from './providers';

/**
 * The plugs against real PostgreSQL built from the migrations (scripts/build-migration-db.sh):
 * a signed webhook arrives through the inbound door, is recorded once however often it is
 * repeated, asks the demo AI model for a summary through the outbox, and the summary is posted to
 * a partner through the webhook plug. Swapping the demo model or partner for a real one changes
 * only the handler.
 */
const serviceAccount = edloveUuidV8ProfileV1AccountVector.uuid;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 4,
  statement_timeout: 5000,
});
const store = new OperationStore(pool);
const secret = 'whsec_demo_only';
const verify = createInboundVerifier([
  { id: 'exams-board-demo', secrets: [secret], perMinute: 30 },
]);
const allow = async () => {};
const poll = {
  signal: AbortSignal.timeout(10_000),
  leaseMs: 5_000,
  limit: 10,
  retryAfterMs: 1_000,
};

beforeAll(async () => {
  if (process.env.API_DATABASE_TEST !== '1' || !process.env.DATABASE_URL)
    throw new Error('API_DATABASE_TEST=1 and DATABASE_URL (a disposable database) are required');
  if (!new URL(process.env.DATABASE_URL).pathname.slice(1).startsWith('pjc_api_foundation_'))
    throw new Error('Refusing a database outside the isolated foundation prefix');
  await pool.query('insert into public.users(id) values ($1) on conflict (id) do nothing', [
    serviceAccount,
  ]);
});
beforeEach(async () => {
  await pool.query('truncate public.operation_receipts, public.external_effect_intents');
});
afterAll(async () => {
  await pool.query('truncate public.operation_receipts, public.external_effect_intents');
  await pool.end();
});

/** What the inbound procedure does once the door has accepted a delivery. */
async function receive(delivery: Parameters<typeof verify>[0]) {
  const verdict = verify(delivery);
  if (!verdict.ok) return { refused: verdict.reason };
  const result = await store.execute(
    {
      accountId: serviceAccount,
      scope: `inbound:${verdict.sender}`,
      capability: 'inbound.exams.v1',
      key: verdict.receiptKey,
      payload: verdict.payload as never,
    },
    {
      authorize: allow,
      mutate: async (_client, enqueue) => {
        const notice = verdict.payload as { id: string; text: string };
        await enqueue({
          name: 'ai.complete',
          key: `summary:${notice.id}`,
          payload: { prompt: notice.text },
          privacyClass: 'minimal',
          purpose: 'summarise an exams-board notice for teachers',
        });
        return { received: notice.id };
      },
    },
  );
  return { replayed: result.replayed, operationId: result.operationId };
}

function signed(body: string) {
  const ts = Math.floor(Date.now() / 1000);
  return {
    senderId: 'exams-board-demo',
    timestamp: String(ts),
    signature: signInbound(secret, ts, body),
    body,
  };
}

describe('plugs end to end on the migrations’ database', () => {
  it('records a webhook once however often it arrives, then runs the AI and partner plugs', async () => {
    const body = JSON.stringify({
      id: 'notice-42',
      text: 'O/L practical exams move to the week of 18 January in all provinces',
    });
    const first = await receive(signed(body));
    const again = await Promise.all(Array.from({ length: 5 }, () => receive(signed(body))));
    expect(first).toMatchObject({ replayed: false });
    expect(again.every((r) => 'replayed' in r && r.replayed)).toBe(true);
    expect((await pool.query('select 1 from public.external_effect_intents')).rowCount).toBe(1);

    const summaries: string[] = [];
    const ai = textModelEffect(demoTextModel, {
      capability: 'inbound.exams.v1',
      authorize: allow,
      onResult: async (_e, text) => {
        summaries.push(text);
      },
    });
    expect(await dispatchDueEffects(store, [ai], poll)).toEqual({
      acknowledged: 1,
      failed: 0,
      uncertain: 0,
    });
    expect(summaries[0]).toMatch(/^O\/L practical exams/);
    const row = await pool.query<{ status: string; provider_event_id: string }>(
      'select status, provider_event_id from public.external_effect_intents',
    );
    expect(row.rows[0]).toMatchObject({
      status: 'dispatched',
      provider_event_id: expect.stringMatching(/^demo-echo:demo-\d+$/),
    });
    // Nothing is sent twice: a second poll finds no work.
    expect(await dispatchDueEffects(store, [ai], poll)).toEqual({
      acknowledged: 0,
      failed: 0,
      uncertain: 0,
    });
  });

  it('refuses forged and flooding deliveries without touching the database', async () => {
    // Its own door, so the flood below uses up only this test's allowance.
    const door = createInboundVerifier([
      { id: 'exams-board-demo', secrets: [secret], perMinute: 30 },
    ]);
    const receive = async (d: Parameters<typeof door>[0]) => {
      const v = door(d);
      return v.ok ? { accepted: true } : { refused: v.reason };
    };
    const body = JSON.stringify({ id: 'notice-43', text: 'x' });
    expect(await receive({ ...signed(body), signature: signInbound('guess', 1, body) })).toEqual({
      refused: 'bad_signature',
    });
    const flood = await Promise.all(
      Array.from({ length: 100 }, () => receive({ ...signed(body), signature: 'ff' })),
    );
    expect(
      flood.filter((r) => 'refused' in r && r.refused === 'rate_limited').length,
    ).toBeGreaterThan(60);
    expect((await pool.query('select 1 from public.operation_receipts')).rowCount).toBe(0);
  });

  it('a partner webhook that fails is retried later, not lost and not repeated at once', async () => {
    const body = JSON.stringify({ id: 'notice-44', text: 'Sports meet postponed' });
    expect(await receive(signed(body))).toMatchObject({ replayed: false });
    let calls = 0;
    const partner = webhookEffect({
      capability: 'inbound.exams.v1',
      url: 'https://partner.example.org/hooks',
      secret: 'partner-secret',
      authorize: allow,
      fetchOptions: {
        resolve: async () => ['93.184.216.34'],
        transport: async () => {
          calls += 1;
          return { status: 503, contentType: 'text/plain', body: (async function* () {})() };
        },
      },
    });
    // The webhook plug answers for the same effect name in this demo, as a second provider would.
    const asWebhook = { ...partner, effectName: 'ai.complete' };
    // A failed call is "uncertain": the partner might have acted, so the work keeps its lease
    // and is retried only after the lease runs out, through the handler's recovery step.
    expect(await dispatchDueEffects(store, [asWebhook], poll)).toEqual({
      acknowledged: 0,
      failed: 0,
      uncertain: 1,
    });
    expect(await dispatchDueEffects(store, [asWebhook], poll)).toEqual({
      acknowledged: 0,
      failed: 0,
      uncertain: 0,
    });
    expect(calls).toBe(1);
    const row = await pool.query<{ status: string; attempts: number }>(
      'select status, attempts from public.external_effect_intents',
    );
    expect(row.rows[0]).toMatchObject({ status: 'dispatching', attempts: 1 });
  });
});
