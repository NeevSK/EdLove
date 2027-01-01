import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The door for something the outside world sends us: a webhook, a finished AI job, a payment
 * notice. One verifier per sender. A delivery is accepted only if it is signed with that sender's
 * secret, is recent, is small enough, and the sender hasn't gone over its rate; a repeat of an
 * event already received is harmless because its receipt key is derived from the event id.
 *
 * Signature: hex HMAC-SHA256 of `${timestamp}.${body}`, sent with the timestamp in seconds.
 */

export interface InboundSender {
  readonly id: string;
  readonly secrets: readonly string[]; // more than one while a secret is being rotated
  readonly maxBodyBytes?: number;
  readonly perMinute?: number;
}

export type InboundRefusal =
  | 'unknown_sender'
  | 'too_large'
  | 'stale_or_future'
  | 'bad_signature'
  | 'rate_limited'
  | 'malformed';

export type InboundVerdict =
  | {
      readonly ok: true;
      readonly sender: string;
      readonly eventId: string;
      readonly receiptKey: string;
      readonly payload: unknown;
    }
  | { readonly ok: false; readonly reason: InboundRefusal };

export function signInbound(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** A receipt key in the uuid shape operation_receipts takes, the same for the same event. */
export function inboundReceiptKey(senderId: string, eventId: string): string {
  const h = createHash('sha256').update(`inbound\u0000${senderId}\u0000${eventId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** A fixed-window counter per sender. In production this lives beside api_request_budgets. */
export function createRateGate(now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string, perMinute: number): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= 60_000) {
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= perMinute;
  };
}

export function createInboundVerifier(
  senders: readonly InboundSender[],
  options: {
    now?: () => number;
    toleranceSeconds?: number;
    gate?: ReturnType<typeof createRateGate>;
  } = {},
) {
  const now = options.now ?? Date.now;
  const tolerance = options.toleranceSeconds ?? 300;
  const gate = options.gate ?? createRateGate(now);
  const byId = new Map(senders.map((s) => [s.id, s]));
  return (delivery: {
    readonly senderId: string;
    readonly timestamp: string | null;
    readonly signature: string | null;
    readonly body: string;
  }): InboundVerdict => {
    const sender = byId.get(delivery.senderId);
    if (!sender) return { ok: false, reason: 'unknown_sender' };
    // The rate gate comes first, so a flood of junk costs one counter, not a signature check each.
    if (!gate(sender.id, sender.perMinute ?? 60)) return { ok: false, reason: 'rate_limited' };
    if (Buffer.byteLength(delivery.body) > (sender.maxBodyBytes ?? 64_000))
      return { ok: false, reason: 'too_large' };
    const ts = Number(delivery.timestamp);
    if (!Number.isInteger(ts) || Math.abs(now() / 1000 - ts) > tolerance)
      return { ok: false, reason: 'stale_or_future' };
    const given = Buffer.from(delivery.signature ?? '', 'hex');
    const matches = sender.secrets.some((secret) => {
      const expected = Buffer.from(signInbound(secret, ts, delivery.body), 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    if (!matches) return { ok: false, reason: 'bad_signature' };
    let payload: unknown;
    try {
      payload = JSON.parse(delivery.body);
    } catch {
      return { ok: false, reason: 'malformed' };
    }
    const eventId = (payload as { id?: unknown } | null)?.id;
    if (typeof eventId !== 'string' || eventId.length === 0 || eventId.length > 200)
      return { ok: false, reason: 'malformed' };
    return {
      ok: true,
      sender: sender.id,
      eventId,
      receiptKey: inboundReceiptKey(sender.id, eventId),
      payload,
    };
  };
}
