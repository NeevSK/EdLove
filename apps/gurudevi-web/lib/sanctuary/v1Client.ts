import { assertSecureApiUrl } from '@repo/core/api/transportSecurity';
import { createAuthenticatedV1Client } from '@repo/core/api/v1/client';
import type { AppContractClient } from '@repo/core/api/v1/contract';
import { createBrowserSupabaseClient } from '../supabase/browser';

let client: AppContractClient | undefined;

function apiOrigin(): string {
  const origin = (
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ??
    process.env.NEXT_PUBLIC_API_URL
  )
    ?.trim()
    .replace(/\/+$/, '');
  if (!origin) throw new Error('Sanctuary services are not configured in this build.');
  assertSecureApiUrl(origin);
  return origin;
}

/**
 * Shared browser client for Sanctuary `/api/v1`.
 * Created lazily so builds without an API origin still start cleanly.
 */
export function getWebV1Client(): AppContractClient {
  client ??= createAuthenticatedV1Client({
    origin: apiOrigin(),
    getAccessToken: async () => {
      const supabase = createBrowserSupabaseClient();
      if (!supabase) return null;
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
  });
  return client;
}
