import { describe, expect, it, vi } from 'vitest';
import { createPollGate } from './polling';

const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

describe('createPollGate', () => {
  it('collapses focus + visibilitychange firing together into one run', async () => {
    let now = 0;
    const task = vi.fn(async () => undefined);
    const gate = createPollGate(task, { minIntervalMs: 5000, now: () => now });
    await gate.trigger({ force: true }); // initial load
    now = 60_000;
    const ran = await Promise.all([gate.trigger(), gate.trigger()]); // focus + visibilitychange
    expect(ran).toEqual([true, false]);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('skips while a run is still in flight, even when forced', async () => {
    const pending = deferred();
    const task = vi.fn(() => pending.promise);
    const gate = createPollGate(task);
    const first = gate.trigger({ force: true });
    expect(await gate.trigger({ force: true })).toBe(false);
    expect(gate.running).toBe(true);
    pending.resolve();
    expect(await first).toBe(true);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('runs again once the minimum interval has passed (the 30s interval tick)', async () => {
    let now = 0;
    const task = vi.fn(async () => undefined);
    const gate = createPollGate(task, { minIntervalMs: 5000, now: () => now });
    await gate.trigger({ force: true });
    now = 4_999;
    expect(await gate.trigger()).toBe(false);
    now = 30_000;
    expect(await gate.trigger()).toBe(true);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('does not poll while blocked (punch in/out in progress)', async () => {
    let busy = true;
    const task = vi.fn(async () => undefined);
    const gate = createPollGate(task, { isBlocked: () => busy });
    expect(await gate.trigger({ force: true })).toBe(false);
    busy = false;
    expect(await gate.trigger({ force: true })).toBe(true);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('releases the gate when the task fails', async () => {
    let now = 0;
    const task = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const gate = createPollGate(task, { now: () => now });
    await expect(gate.trigger({ force: true })).rejects.toThrow('offline');
    expect(gate.running).toBe(false);
    now = 10_000;
    expect(await gate.trigger()).toBe(true);
  });
});
