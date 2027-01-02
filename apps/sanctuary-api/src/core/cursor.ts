// Page cursors for every module's lists: the last row's (key, id), opaque to the client.
import { ORPCError } from '@orpc/server';

/** A cursor is the last row's (key, id), opaque to the client. */
export function encodeCursor(at: Date | string | number, id: string): string {
  const key = at instanceof Date ? at.toISOString() : at;
  return Buffer.from(JSON.stringify([key, id])).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A time-keyed cursor, or null when none was given. Anything else is BAD_CURSOR. */
export function decodeCursor(cursor: string | undefined): [string, string] | null {
  if (cursor === undefined) return null;
  const value = parseCursor(cursor);
  if (typeof value[0] === 'string' && !Number.isNaN(Date.parse(value[0])))
    return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}

/** A number-keyed cursor (a position such as a roll number), or null when none was given. */
export function decodeNumberCursor(cursor: string | undefined): [number, string] | null {
  if (cursor === undefined) return null;
  const value = parseCursor(cursor);
  if (typeof value[0] === 'number' && Number.isSafeInteger(value[0])) return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}

function parseCursor(cursor: string): [unknown, string] {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new ORPCError('BAD_CURSOR');
  }
  if (Array.isArray(value) && value.length === 2 && typeof value[1] === 'string' && UUID.test(value[1]))
    return [value[0], value[1]];
  throw new ORPCError('BAD_CURSOR');
}
