import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * The one way the API fetches something on the open internet (an RSS feed, a partner catalogue,
 * a webhook target). It refuses anything that could reach inside our own network, and it caps
 * time and size so a slow or huge answer can't tie the server up.
 *
 * The address check runs again when the connection opens, so a name that resolved to a public
 * address a moment ago and to a private one now (DNS rebinding) is still refused.
 */

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
  ['64:ff9b::', 96],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

/** True only for an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6) {
    // An IPv4 address written as IPv6 (::ffff:127.0.0.1) is judged as the IPv4 address.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped?.[1]) return !blocked.check(mapped[1], 'ipv4');
    return !blocked.check(address, 'ipv6');
  }
  return !blocked.check(address, 'ipv4');
}

export type FetchRefusal =
  | 'not_https'
  | 'credentials_in_url'
  | 'port_not_allowed'
  | 'host_not_allowed'
  | 'address_not_public'
  | 'redirect_not_followed'
  | 'too_large'
  | 'timed_out'
  | 'content_type_not_allowed'
  | 'upstream_error';

/** A refused fetch: a plain Error carrying its reason (it never crosses the wire). */
export type SafeFetchRefusedError = Error & {
  readonly reason: FetchRefusal;
  readonly safeFetchRefused: true;
};

export function refusedFetch(reason: FetchRefusal): SafeFetchRefusedError {
  return Object.assign(new Error(`Outbound fetch refused: ${reason}`), {
    reason,
    safeFetchRefused: true as const,
  });
}

export function isFetchRefusal(error: unknown): error is SafeFetchRefusedError {
  return (
    error instanceof Error && (error as Partial<SafeFetchRefusedError>).safeFetchRefused === true
  );
}

export interface SafeFetchOptions {
  /** Hosts this caller may reach; anything else is refused before any lookup. */
  readonly allowHosts?: readonly string[];
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly allowContentTypes?: readonly string[];
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** For tests and demos: replaces the network; the URL and address checks still run first. */
  readonly transport?: Transport;
  readonly resolve?: (host: string) => Promise<readonly string[]>;
}

export type Transport = (
  url: URL,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<{ status: number; contentType: string; body: AsyncIterable<Uint8Array> }>;

/** Checks a URL before anything is sent. Throws a refusal with the reason. */
export async function checkTarget(
  raw: string,
  options: Pick<SafeFetchOptions, 'allowHosts' | 'resolve'> = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refusedFetch('host_not_allowed');
  }
  if (url.protocol !== 'https:') throw refusedFetch('not_https');
  if (url.username || url.password) throw refusedFetch('credentials_in_url');
  if (url.port && url.port !== '443') throw refusedFetch('port_not_allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (options.allowHosts && !options.allowHosts.includes(host))
    throw refusedFetch('host_not_allowed');
  const addresses = isIP(host) ? [host] : await (options.resolve ?? resolveAll)(host);
  if (addresses.length === 0 || !addresses.every(isPublicAddress))
    throw refusedFetch('address_not_public');
  return url;
}

function resolveAll(host: string): Promise<readonly string[]> {
  return new Promise((resolve) => {
    dnsLookup(host, { all: true }, (error, found: LookupAddress[]) =>
      resolve(error ? [] : found.map((a) => a.address)),
    );
  });
}

/** Lookup for the socket itself: the address is checked again at connect time. */
export function guardedLookup(
  host: string,
  options: object,
  callback: (error: Error | null, address: string | LookupAddress[], family?: number) => void,
): void {
  dnsLookup(host, { ...options, all: true }, (error, found: LookupAddress[]) => {
    if (error) return callback(error, []);
    const bad = found.find((a) => !isPublicAddress(a.address));
    if (bad || found.length === 0) return callback(refusedFetch('address_not_public'), []);
    const wantsAll = (options as { all?: boolean }).all === true;
    if (wantsAll) return callback(null, found);
    const first = found[0] as LookupAddress;
    callback(null, first.address, first.family);
  });
}

const httpsTransport: Transport = (url, init) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      { method: init.method, headers: init.headers, lookup: guardedLookup, signal: init.signal },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          contentType: String(res.headers['content-type'] ?? ''),
          body: res,
        });
      },
    );
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });

/** Fetches a public https URL within the caps, or throws a refusal (see isFetchRefusal). */
export async function safeFetch(
  raw: string,
  options: SafeFetchOptions = {},
): Promise<{ status: number; contentType: string; text: string }> {
  const url = await checkTarget(raw, options);
  const maxBytes = options.maxBytes ?? 1_000_000;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 5_000);
  let response: Awaited<ReturnType<Transport>>;
  try {
    response = await (options.transport ?? httpsTransport)(url, {
      method: options.method ?? 'GET',
      headers: { 'user-agent': 'gurudevi-fetch/1', ...(options.headers ?? {}) },
      body: options.body,
      signal,
    });
  } catch (error) {
    if (isFetchRefusal(error)) throw error;
    throw refusedFetch(signal.aborted ? 'timed_out' : 'upstream_error');
  }
  if (response.status >= 300 && response.status < 400) throw refusedFetch('redirect_not_followed');
  const type = response.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (options.allowContentTypes && !options.allowContentTypes.includes(type))
    throw refusedFetch('content_type_not_allowed');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) throw refusedFetch('too_large');
      chunks.push(chunk);
    }
  } catch (error) {
    if (isFetchRefusal(error)) throw error;
    throw refusedFetch(signal.aborted ? 'timed_out' : 'upstream_error');
  }
  return {
    status: response.status,
    contentType: type,
    text: Buffer.concat(chunks).toString('utf8'),
  };
}
