/**
 * Short-lived memory of the account checks done on every request (status, role, token version).
 *
 * Every API call re-checks the signed-in account so that disabling someone, deleting them or changing a
 * password takes effect at once. Doing that lookup on every call costs a database round trip each time,
 * so the answer is remembered briefly. Any change to a user through the app clears it immediately (see the
 * hooks in models.ts); a change made outside the app is picked up within TTL_MS.
 */
const TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 30_000;
const MAX_ENTRIES = 2_000;

export type CachedUser = { _id: unknown; loginId: string; role: string; employeeId?: string | null; status?: string; tokenVersion?: number };
const entries = new Map<string, { user: CachedUser | null; until: number }>();
// Bumped on every clear, so a lookup that was already running when a user changed is not remembered.
let generation = 0;
export const authGeneration = () => generation;

export function cachedUser(id: string): CachedUser | null | undefined {
  const entry = entries.get(id);
  if (!entry) return undefined;
  if (entry.until <= Date.now()) { entries.delete(id); return undefined; }
  return entry.user;
}

export function rememberUser(id: string, user: CachedUser | null, lookedUpAt: number) {
  if (TTL_MS <= 0 || lookedUpAt !== generation) return;
  if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
  entries.set(id, { user, until: Date.now() + TTL_MS });
}

/** Forget every remembered account (called whenever any user record changes). */
export function clearAuthCache() { generation++; entries.clear(); }
