import { createHmac } from 'node:crypto';
import type { EffectHandler } from '../operations/dispatcher';
import type { ClaimedEffect } from '../operations/store';
import { type SafeFetchOptions, safeFetch } from './safeFetch';

/**
 * Outbound plugs. Each one is an EffectHandler for the existing dispatcher: the command that
 * wants something done records an intent inside its own transaction, and the handler delivers it.
 * A new provider is a new handler; nothing else in the API changes.
 */

/** Anything that can turn a prompt into text. The demo and a real model both fit it. */
export interface TextModel {
  readonly name: string;
  complete(
    input: { prompt: string; maxWords: number },
    signal: AbortSignal,
  ): Promise<{ text: string; requestId: string }>;
}

/** A stand-in model for demos and tests: it returns the first words of the prompt. */
export const demoTextModel: TextModel = {
  name: 'demo-echo',
  async complete({ prompt, maxWords }) {
    const words = prompt.split(/\s+/).filter(Boolean).slice(0, maxWords);
    return { text: words.join(' '), requestId: `demo-${words.length}` };
  },
};

export function textModelEffect(
  model: TextModel,
  options: {
    capability: string;
    authorize: EffectHandler['authorize'];
    onResult: (effect: ClaimedEffect, text: string) => Promise<void>;
  },
): EffectHandler {
  return {
    capability: options.capability,
    effectName: 'ai.complete',
    authorize: options.authorize,
    async dispatch(effect, signal) {
      const payload = effect.payload as { prompt?: unknown };
      if (typeof payload.prompt !== 'string' || payload.prompt.length > 8_000)
        throw new Error('Prompt missing or too long');
      const result = await model.complete({ prompt: payload.prompt, maxWords: 60 }, signal);
      await options.onResult(effect, result.text);
      return { providerEventId: `${model.name}:${result.requestId}` };
    },
  };
}

/** Posts the effect's payload, signed, to a partner's https endpoint through safeFetch. */
export function webhookEffect(options: {
  capability: string;
  url: string;
  secret: string;
  authorize: EffectHandler['authorize'];
  fetchOptions?: SafeFetchOptions;
  now?: () => number;
}): EffectHandler {
  return {
    capability: options.capability,
    effectName: 'webhook.post',
    authorize: options.authorize,
    // Every post carries the effect's key as its id, and partners must ignore an id they have
    // already seen, so sending again after an unclear outcome is safe.
    recover: async () => ({ status: 'retry' }),
    async dispatch(effect) {
      const body = JSON.stringify({ id: effect.idempotency_key, data: effect.payload });
      const ts = Math.floor((options.now ?? Date.now)() / 1000);
      const signature = createHmac('sha256', options.secret).update(`${ts}.${body}`).digest('hex');
      const res = await safeFetch(options.url, {
        maxBytes: 16_000,
        timeoutMs: 5_000,
        ...options.fetchOptions,
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          'x-timestamp': String(ts),
          'x-signature': signature,
        },
      });
      if (res.status < 200 || res.status >= 300) throw new Error(`Partner answered ${res.status}`);
      return { providerEventId: `webhook:${effect.idempotency_key}` };
    },
  };
}
