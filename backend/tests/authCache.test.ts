import { afterEach, describe, expect, it, vi } from 'vitest';

// The cache is off under NODE_ENV=test (so route tests always see their mocked users); load it as production would.
async function loadCache() {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  return import('../src/authCache.js');
}
const user = { _id: 'u1', loginId: 'AE0001', role: 'EMPLOYEE', employeeId: 'AE0001', status: 'ACTIVE', tokenVersion: 0 };

describe('sign-in check cache', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('remembers an account briefly, then looks it up again', async () => {
    vi.useFakeTimers();
    const cache = await loadCache();
    expect(cache.cachedUser('u1')).toBeUndefined();
    cache.rememberUser('u1', user, cache.authGeneration());
    expect(cache.cachedUser('u1')).toEqual(user);
    vi.advanceTimersByTime(31_000);
    expect(cache.cachedUser('u1')).toBeUndefined();
  });

  it('forgets everything as soon as any user changes', async () => {
    const cache = await loadCache();
    cache.rememberUser('u1', user, cache.authGeneration());
    cache.clearAuthCache();
    expect(cache.cachedUser('u1')).toBeUndefined();
  });

  it('does not remember a lookup that was running while a user changed', async () => {
    const cache = await loadCache();
    const startedAt = cache.authGeneration();
    cache.clearAuthCache(); // e.g. the account was disabled while the old record was being read
    cache.rememberUser('u1', user, startedAt);
    expect(cache.cachedUser('u1')).toBeUndefined();
  });

  it('is off in tests so route tests always read their own users', async () => {
    vi.resetModules();
    const cache = await import('../src/authCache.js');
    cache.rememberUser('u1', user, cache.authGeneration());
    expect(cache.cachedUser('u1')).toBeUndefined();
  });
});
