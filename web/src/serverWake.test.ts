import { describe, expect, it, vi } from 'vitest';
import { createServerWake, DEFAULT_STARTUP_MS, FRESH_FOR_MS, healthUrlFor, startupCountdown, startupEstimateMs, WAKE_LIMIT_MS } from './serverWake';

function setup(answers: Array<number | 'error'>, options: { online?: boolean } = {}) {
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const fetchImpl = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    clock += 500;
    if (next === 'error') throw new TypeError('Failed to fetch');
    return new Response('{}', { status: next });
  });
  const wake = createServerWake({
    healthUrl: 'https://api.example.com/health',
    fetchImpl: fetchImpl as any,
    now: () => clock,
    sleep: async ms => { sleeps.push(ms); clock += ms; },
    isOnline: () => options.online ?? true
  });
  return { wake, fetchImpl, sleeps, advance: (ms: number) => { clock += ms; } };
}

describe('healthUrlFor', () => {
  it('points at /health on the API origin', () => {
    expect(healthUrlFor('https://aemate-i7hq.onrender.com/api')).toBe('https://aemate-i7hq.onrender.com/health');
    expect(healthUrlFor('http://192.168.1.5:5000/api')).toBe('http://192.168.1.5:5000/health');
    expect(healthUrlFor('/api', 'https://app.example.com')).toBe('https://app.example.com/health');
  });
});

describe('server wake', () => {
  it('asks /health once when the server is warm, then lets changes through at once', async () => {
    const { wake, fetchImpl } = setup([200]);
    await wake.ensureAwake();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(wake.getSnapshot().state).toBe('ready');
    await wake.ensureAwake();
    await wake.ensureAwake();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps asking through a cold start (router errors, then "starting") until the server is ready', async () => {
    const { wake, fetchImpl, sleeps } = setup(['error', 502, 503, 200]);
    const states: string[] = [];
    wake.subscribe(() => states.push(wake.getSnapshot().state));
    await wake.ensureAwake();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([1000, 2000, 3000]);
    expect(states).toEqual(['waking', 'ready']);
  });

  it('shares one wake between everything waiting on it', async () => {
    const { wake, fetchImpl } = setup([503, 200]);
    wake.wakeIfStale();
    await Promise.all([wake.ensureAwake(), wake.ensureAwake(), wake.wake()]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('wakes again once the server has been quiet long enough to fall asleep', async () => {
    const { wake, fetchImpl, advance } = setup([200]);
    await wake.ensureAwake();
    advance(FRESH_FOR_MS - 1);
    await wake.ensureAwake();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(2);
    await wake.ensureAwake();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('an answer to a normal request counts as the server being awake', async () => {
    const { wake, fetchImpl } = setup([200]);
    wake.markAlive();
    await wake.ensureAwake();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives up after the limit, lets requests fail fast for a while, then tries again', async () => {
    const { wake, fetchImpl, advance } = setup(['error']);
    await expect(wake.wake()).resolves.toBe(false);
    expect(wake.getSnapshot().state).toBe('unreachable');
    const calls = fetchImpl.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    await wake.ensureAwake(); // cooling down: no new wait
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
    advance(WAKE_LIMIT_MS);
    fetchImpl.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await wake.ensureAwake();
    expect(wake.getSnapshot().state).toBe('ready');
  });

  it('does not wait or ask while the device is offline', async () => {
    const { wake, fetchImpl } = setup([200], { online: false });
    wake.wakeIfStale();
    await wake.ensureAwake();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('treats any answer below 500 as the server being up, so a wrong address cannot hold changes', async () => {
    const { wake, fetchImpl } = setup([404]);
    await expect(wake.wake()).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('is off without a health address', async () => {
    const wake = createServerWake({ healthUrl: '', fetchImpl: vi.fn() as any });
    await expect(wake.wake()).resolves.toBe(true);
  });
});

describe('cold start measurement', () => {
  it('reports how long a real start-up took, and not a quick answer', async () => {
    const onColdStart = vi.fn();
    let clock = 0;
    const answers = ['error', 'error', 'error', 200] as const;
    const wake = createServerWake({
      healthUrl: 'https://api.example.com/health',
      fetchImpl: (async () => { clock += 2000; const next = answers[Math.min(calls++, answers.length - 1)]; if (next === 'error') throw new TypeError('x'); return new Response('{}', { status: next }); }) as any,
      now: () => clock, sleep: async ms => { clock += ms; }, isOnline: () => true, onColdStart
    });
    let calls = 0;
    await wake.wake();
    expect(onColdStart).toHaveBeenCalledWith(14_000); // 4 answers x 2 s + waits of 1, 2, 3 s
    calls = 3; clock += FRESH_FOR_MS;
    await wake.wake();
    expect(onColdStart).toHaveBeenCalledTimes(1);
  });
});

describe('startup countdown', () => {
  it('estimates from the last start-up on this device, within bounds', () => {
    expect(startupEstimateMs(null)).toBe(DEFAULT_STARTUP_MS);
    expect(startupEstimateMs(Number.NaN)).toBe(DEFAULT_STARTUP_MS);
    expect(startupEstimateMs(40_000)).toBe(46_000);
    expect(startupEstimateMs(3_000)).toBe(20_000);
    expect(startupEstimateMs(300_000)).toBe(90_000);
  });

  it('counts down whole seconds, fills the bar, and admits when it runs over', () => {
    expect(startupCountdown(0, 50_000)).toEqual({ secondsLeft: 50, progress: 0.02, overdue: false });
    expect(startupCountdown(12_300, 50_000)).toEqual({ secondsLeft: 38, progress: 0.246, overdue: false });
    expect(startupCountdown(49_900, 50_000).secondsLeft).toBe(1);
    expect(startupCountdown(49_900, 50_000).progress).toBe(0.95);
    expect(startupCountdown(50_000, 50_000)).toEqual({ secondsLeft: 0, progress: 0.95, overdue: true });
    expect(startupCountdown(80_000, 50_000).overdue).toBe(true);
  });
});
