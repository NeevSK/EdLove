import { describe, expect, it } from 'vitest';
import type { ClaimedEffect } from '../operations/store';
import { createInboundVerifier, createRateGate, inboundReceiptKey, signInbound } from './inbound';
import { demoTextModel, textModelEffect, webhookEffect } from './providers';
import { readFeed } from './rss';
import {
  checkTarget,
  guardedLookup,
  isFetchRefusal,
  isPublicAddress,
  safeFetch,
  type Transport,
} from './safeFetch';

const publicDns = async () => ['93.184.216.34'];
const reply =
  (status: number, body: string, contentType = 'application/rss+xml'): Transport =>
  async () => ({
    status,
    contentType,
    body: (async function* () {
      yield new TextEncoder().encode(body);
    })(),
  });
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'accepted';
  } catch (error) {
    return isFetchRefusal(error) ? error.reason : String(error);
  }
};

describe('outbound fetch refuses every way into our own network', () => {
  it.each([
    ['http://feeds.example.org/rss', 'not_https'],
    ['https://user:pass@feeds.example.org/rss', 'credentials_in_url'],
    ['https://feeds.example.org:8443/rss', 'port_not_allowed'],
    ['https://127.0.0.1/admin', 'address_not_public'],
    ['https://169.254.169.254/latest/meta-data', 'address_not_public'],
    ['https://[::1]/', 'address_not_public'],
    ['https://[::ffff:10.0.0.5]/', 'address_not_public'],
    ['https://192.168.1.10/', 'address_not_public'],
  ])('%s is refused (%s)', async (url, reason) => {
    expect(await refusal(checkTarget(url, { resolve: publicDns }))).toBe(reason);
  });

  it('refuses a public-looking name that resolves inside', async () => {
    expect(
      await refusal(
        checkTarget('https://looks-fine.example/', { resolve: async () => ['10.1.2.3'] }),
      ),
    ).toBe('address_not_public');
  });

  it('refuses a host outside the caller’s allow list before any lookup', async () => {
    let looked = false;
    const resolve = async () => {
      looked = true;
      return ['93.184.216.34'];
    };
    expect(
      await refusal(
        checkTarget('https://other.example/', { allowHosts: ['feeds.example.org'], resolve }),
      ),
    ).toBe('host_not_allowed');
    expect(looked).toBe(false);
  });

  it('checks the address again when the socket opens (DNS rebinding)', async () => {
    const result = await new Promise<string>((resolve) =>
      guardedLookup('localhost', {}, (error) =>
        resolve(isFetchRefusal(error) ? error.reason : 'opened'),
      ),
    );
    expect(result).toBe('address_not_public');
  });

  it('caps size, refuses redirects and unexpected content types', async () => {
    const big = 'x'.repeat(2_000);
    const base = { resolve: publicDns };
    expect(
      await refusal(
        safeFetch('https://feeds.example.org/', {
          ...base,
          maxBytes: 1_000,
          transport: reply(200, big),
        }),
      ),
    ).toBe('too_large');
    expect(
      await refusal(
        safeFetch('https://feeds.example.org/', { ...base, transport: reply(302, '') }),
      ),
    ).toBe('redirect_not_followed');
    expect(
      await refusal(
        safeFetch('https://feeds.example.org/', {
          ...base,
          allowContentTypes: ['application/rss+xml'],
          transport: reply(200, '<html/>', 'text/html'),
        }),
      ),
    ).toBe('content_type_not_allowed');
  });

  it('times out a provider that never answers', async () => {
    const hang: Transport = (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    expect(
      await refusal(
        safeFetch('https://slow.example.org/', {
          resolve: publicDns,
          timeoutMs: 50,
          transport: hang,
        }),
      ),
    ).toBe('timed_out');
  });

  it('knows public from private addresses', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
    for (const a of [
      '127.0.0.1',
      '10.0.0.1',
      '172.20.0.1',
      '100.64.0.1',
      'fe80::1',
      'fd00::1',
      '::',
      'not-an-ip',
    ])
      expect(isPublicAddress(a)).toBe(false);
  });
});

describe('RSS plug: a pulled source becomes a rebuildable, labelled copy', () => {
  const feed = `<?xml version="1.0"?><rss><channel>
    <item><title>Exam timetable &amp; venues</title><link>https://moe.example.lk/t</link><guid>t-1</guid><pubDate>Mon, 28 Dec 2026 08:00:00 GMT</pubDate></item>
    <item><title><![CDATA[<b>Holiday</b> notice]]></title><link>javascript:alert(1)</link></item>
  </channel></rss>`;

  it('reads items through safeFetch and labels the copy with its source', async () => {
    const res = await safeFetch('https://moe.example.lk/feed', {
      resolve: publicDns,
      transport: reply(200, feed),
    });
    const copy = readFeed(res.text, 'https://moe.example.lk/feed', {
      now: new Date('2026-12-30T00:00:00Z'),
    });
    expect(copy.source).toBe('https://moe.example.lk/feed');
    expect(copy.items.map((i) => i.title)).toEqual(['Exam timetable & venues', 'Holiday notice']);
    expect(copy.items[1]?.link).toBeNull(); // a javascript: link never survives
  });

  it('refuses a feed that declares entities (billion laughs, external files)', () => {
    expect(() => readFeed('<!DOCTYPE x [<!ENTITY a "aaaa">]><rss/>', 'https://x.example/')).toThrow(
      /DOCTYPE/,
    );
  });

  it('keeps at most the configured number of items', () => {
    const many = `<rss>${'<item><title>a</title></item>'.repeat(500)}</rss>`;
    expect(readFeed(many, 'https://x.example/', { maxItems: 20 }).items).toHaveLength(20);
  });
});

describe('inbound door: only signed, recent, bounded deliveries from known senders', () => {
  const secret = 'whsec_demo_only';
  const t0 = 1_798_000_000_000;
  const body = JSON.stringify({ id: 'evt_1', type: 'payment.cleared' });
  const ts = Math.floor(t0 / 1000);
  const make = (perMinute = 60) =>
    createInboundVerifier([{ id: 'payments-demo', secrets: [secret], perMinute }], {
      now: () => t0,
    });

  it('accepts a signed delivery and names a stable receipt key', () => {
    const verdict = make()({
      senderId: 'payments-demo',
      timestamp: String(ts),
      signature: signInbound(secret, ts, body),
      body,
    });
    expect(verdict).toMatchObject({
      ok: true,
      eventId: 'evt_1',
      receiptKey: inboundReceiptKey('payments-demo', 'evt_1'),
    });
  });

  it.each([
    ['an unknown sender', { senderId: 'someone-else' }, 'unknown_sender'],
    ['a forged signature', { signature: signInbound('wrong', ts, body) }, 'bad_signature'],
    ['no signature', { signature: null }, 'bad_signature'],
    [
      'an old delivery (replay)',
      { timestamp: String(ts - 3_600), signature: signInbound(secret, ts - 3_600, body) },
      'stale_or_future',
    ],
    ['a changed body', { body: body.replace('cleared', 'refunded') }, 'bad_signature'],
  ])('refuses %s', (_label, change, reason) => {
    const delivery = {
      senderId: 'payments-demo',
      timestamp: String(ts),
      signature: signInbound(secret, ts, body),
      body,
      ...change,
    };
    expect(make()(delivery)).toEqual({ ok: false, reason });
  });

  it('refuses an oversized body before reading it', () => {
    const huge = JSON.stringify({ id: 'evt_2', pad: 'x'.repeat(70_000) });
    expect(
      make()({
        senderId: 'payments-demo',
        timestamp: String(ts),
        signature: signInbound(secret, ts, huge),
        body: huge,
      }),
    ).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });

  it('throttles a flood from one sender, even of junk, and lets it in again next minute', () => {
    let now = t0;
    const gate = createRateGate(() => now);
    const verify = createInboundVerifier(
      [{ id: 'payments-demo', secrets: [secret], perMinute: 5 }],
      { now: () => now, gate },
    );
    const junk = { senderId: 'payments-demo', timestamp: String(ts), signature: '00', body };
    const reasons = Array.from({ length: 50 }, () => (verify(junk) as { reason: string }).reason);
    expect(reasons.slice(0, 5).every((r) => r === 'bad_signature')).toBe(true);
    expect(reasons.slice(5).every((r) => r === 'rate_limited')).toBe(true);
    now += 60_000;
    expect(
      verify({ ...junk, timestamp: String(ts + 60), signature: signInbound(secret, ts + 60, body) })
        .ok,
    ).toBe(true);
  });

  it('accepts either secret while one is being rotated', () => {
    const verify = createInboundVerifier([{ id: 'p', secrets: ['new', 'old'] }], { now: () => t0 });
    expect(
      verify({
        senderId: 'p',
        timestamp: String(ts),
        signature: signInbound('old', ts, body),
        body,
      }).ok,
    ).toBe(true);
  });
});

describe('outbound plugs fit the existing dispatcher', () => {
  const effect = {
    id: 'e1',
    idempotency_key: 'k1',
    payload: {
      prompt: 'Summarise this week: three tests, one trip, and a parents meeting on Friday',
    },
  } as unknown as ClaimedEffect;
  const allow = async () => {};

  it('an AI provider is one handler; the demo model and a real one share the shape', async () => {
    const saved: string[] = [];
    const handler = textModelEffect(demoTextModel, {
      capability: 'learning.summary.v1',
      authorize: allow,
      onResult: async (_e, text) => {
        saved.push(text);
      },
    });
    expect(handler.effectName).toBe('ai.complete');
    expect(await handler.dispatch(effect, AbortSignal.timeout(1000))).toEqual({
      providerEventId: 'demo-echo:demo-13',
    });
    expect(saved[0]).toContain('Summarise this week');
  });

  it('a webhook handler signs what it sends and cannot be pointed inside', async () => {
    let sent: { url: string; headers: Record<string, string>; body?: string } | undefined;
    const ok = webhookEffect({
      capability: 'community.notify.v1',
      url: 'https://partner.example.org/hooks/gurudevi',
      secret: 'partner-secret',
      authorize: allow,
      now: () => 1_798_000_000_000,
      fetchOptions: {
        resolve: publicDns,
        transport: async (url, init) => {
          sent = { url: url.href, headers: init.headers, body: init.body };
          return reply(204, '')(url, init);
        },
      },
    });
    await ok.dispatch(effect, AbortSignal.timeout(1000));
    expect(sent?.headers['x-signature']).toBe(
      signInbound('partner-secret', 1_798_000_000, sent?.body ?? ''),
    );
    const inside = webhookEffect({
      capability: 'c',
      url: 'https://10.0.0.8/hook',
      secret: 's',
      authorize: allow,
    });
    expect(await refusal(inside.dispatch(effect, AbortSignal.timeout(1000)))).toBe(
      'address_not_public',
    );
  });
});

describe('another kind of client (an agent, an MCP server, a script in any language)', () => {
  it('calls a procedure with plain JSON over HTTP, no TypeScript client needed', async () => {
    const { os } = await import('@orpc/server');
    const { z } = await import('zod');
    const { createApp } = await import('../core/app');
    const host = createApp(
      {
        echo: os
          .input(z.strictObject({ text: z.string().max(20) }))
          .handler(({ input }) => input.text),
      },
      { logger: () => {} },
    );
    const call = (body: string) =>
      host.request('/api/v1/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
    const ok = await call('{"json":{"text":"hello"}}');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ json: 'hello' });
    // The contract still decides: a wrong shape is refused whatever the client.
    expect((await call('{"json":{"text":"hello","admin":true}}')).status).toBe(400);
  });

  it('refuses a flood beyond the in-flight limit instead of queuing it', async () => {
    const { os } = await import('@orpc/server');
    const { createApp } = await import('../core/app');
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const host = createApp(
      { slow: os.handler(async () => gate.then(() => 'done')) },
      { maxInFlightRequests: 2, logger: () => {} },
    );
    const send = () => host.request('/api/v1/slow', { method: 'POST', body: '{}' });
    const held = [send(), send()];
    await new Promise((r) => setTimeout(r, 20));
    const flood = await Promise.all(Array.from({ length: 20 }, send));
    expect(flood.every((r) => r.status === 503)).toBe(true);
    release();
    expect((await Promise.all(held)).map((r) => r.status)).toEqual([200, 200]);
  });
});
