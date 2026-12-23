import { headers } from 'next/headers';
import { BACKEND_BASE_URL } from '@/lib/backend/config';

/**
 * Who is calling, as confirmed by the backend that issued the token. Request bodies and queries carry a
 * wallet address or user id too, but those are public values anyone can type, so they prove nothing.
 */
export type CallerCheck = 'match' | 'mismatch' | 'signed_out';

const LOOKUP_TIMEOUT_MS = 8_000;

async function callerIds(authorization: string | null): Promise<string[] | null> {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return null;
  const res = await fetch(`${BACKEND_BASE_URL}/auth/me`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`session lookup failed (${res.status})`);
  const { user } = (await res.json()) as { user?: { id?: unknown; ainAddress?: unknown } };
  const ids = [user?.id, user?.ainAddress].filter((id): id is string => typeof id === 'string' && id !== '');
  return ids.length ? ids.map((id) => id.toLowerCase()) : null;
}

export async function matchCaller(authorization: string | null, claimed: unknown): Promise<CallerCheck> {
  const ids = await callerIds(authorization);
  if (!ids) return 'signed_out';
  return typeof claimed === 'string' && ids.includes(claimed.toLowerCase()) ? 'match' : 'mismatch';
}

/** Does the signed-in caller own this wallet address or user id? Throws when the backend cannot be asked. */
export async function checkCaller(claimed: unknown): Promise<CallerCheck> {
  return matchCaller((await headers()).get('authorization'), claimed);
}
