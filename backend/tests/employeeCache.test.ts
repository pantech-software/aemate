import { afterEach, describe, expect, it, vi } from 'vitest';

// The cache is off under NODE_ENV=test; load it as production would.
async function loadCache() {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  return import('../src/employeeCache.js');
}

describe('employee record cache', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('reads the database once, then again after it expires', async () => {
    vi.useFakeTimers();
    const { rememberedEmployee } = await loadCache();
    const load = vi.fn(async () => ({ employeeId: 'AE0001', status: 'ACTIVE' }));
    await rememberedEmployee('AE0001', load);
    await rememberedEmployee('AE0001', load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    await rememberedEmployee('AE0001', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('reads again as soon as any employee changes, and ignores a read that was running then', async () => {
    const { rememberedEmployee, clearEmployeeCache } = await loadCache();
    let release!: () => void;
    const slow = vi.fn(() => new Promise<any>(resolve => { release = () => resolve({ status: 'ACTIVE' }); }));
    const running = rememberedEmployee('AE0001', slow);
    clearEmployeeCache(); // e.g. the employee was disabled meanwhile
    release(); await running;
    const fresh = vi.fn(async () => ({ status: 'DISABLED' }));
    expect(await rememberedEmployee('AE0001', fresh)).toEqual({ status: 'DISABLED' });
    clearEmployeeCache();
    await rememberedEmployee('AE0001', fresh);
    expect(fresh).toHaveBeenCalledTimes(2);
  });
});
