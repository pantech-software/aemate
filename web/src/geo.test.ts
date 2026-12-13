import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Simulated GPS: tests push readings to the active watcher.
type Watcher = { success: (position: any) => void; error: (error: any) => void };
let watchers: Map<number, Watcher>;
let nextId: number;
const reading = (accuracy: number, latitude = 22.5) => ({ coords: { latitude, longitude: 88.3, accuracy } });
const emit = (accuracy: number) => [...watchers.values()].forEach(watcher => watcher.success(reading(accuracy)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  watchers = new Map(); nextId = 1;
  vi.stubGlobal('window', { setTimeout, clearTimeout, isSecureContext: true });
  vi.stubGlobal('navigator', { geolocation: {
    watchPosition: (success: any, error: any) => { const id = nextId++; watchers.set(id, { success, error }); return id; },
    clearWatch: (id: number) => { watchers.delete(id); }
  } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('fast GPS for punching', () => {
  it('uses a precise reading immediately', async () => {
    const { getBestLocation } = await import('./geo');
    const result = getBestLocation();
    emit(20);
    await expect(result).resolves.toMatchObject({ accuracy: 20 });
    expect(watchers.size).toBe(0);
  });

  it('accepts a reasonable reading after a short wait instead of waiting for a perfect one', async () => {
    const { getBestLocation } = await import('./geo');
    let settled: any;
    void getBestLocation().then(point => { settled = point; });
    emit(120); emit(60);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_600);
    expect(settled).toMatchObject({ accuracy: 60 });
  });

  it('falls back to the best reading at the deadline', async () => {
    const { getBestLocation } = await import('./geo');
    const result = getBestLocation();
    emit(140);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(result).resolves.toMatchObject({ accuracy: 140 });
  });

  it('returns a warmed-up fix instantly without starting a new GPS request', async () => {
    const { getBestLocation, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emit(25);
    const before = watchers.size;
    await expect(getBestLocation()).resolves.toMatchObject({ accuracy: 25 });
    expect(watchers.size).toBe(before);
    stop();
    expect(watchers.size).toBe(0);
  });

  it('does not reuse a stale warmed-up fix', async () => {
    const { readyFix, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emit(25);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(readyFix()).toBeNull();
    stop();
  });

  it('uses a rough reading after a few seconds instead of timing out', async () => {
    const { getBestLocation } = await import('./geo');
    let settled: any;
    void getBestLocation().then(point => { settled = point; });
    expect(watchers.size).toBe(1); // high-accuracy GPS only
    emit(800);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(settled).toMatchObject({ accuracy: 800 });
    expect(watchers.size).toBe(0);
  });

  it('explains when no GPS location is available', async () => {
    const { getBestLocation } = await import('./geo');
    const result = getBestLocation();
    [...watchers.values()][0].error({ code: 2, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2 });
    await expect(result).rejects.toThrow(/location/);
  });

  it('shows an approximate status for a rough reading', async () => {
    const { gpsStatus, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emit(900);
    expect(gpsStatus()).toEqual({ state: 'approximate', accuracy: 900 });
    stop();
  });

  it('explains a blocked permission', async () => {
    const { getBestLocation } = await import('./geo');
    const result = getBestLocation();
    [...watchers.values()][0].error({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2 });
    await expect(result).rejects.toThrow(/Location access is blocked/);
  });
});

// Walking in from outside: an earlier outdoor reading is sharper than the indoor ones that follow, but it is no
// longer where the person is. A punch must use where they are now.
describe('walking into the office', () => {
  const OUTSIDE = 22.502, INSIDE = 22.5;
  const emitAt = (accuracy: number, latitude: number) => [...watchers.values()].forEach(watcher => watcher.success(reading(accuracy, latitude)));

  it('the warmed-up fix follows the person even when the newer reading is rougher', async () => {
    const { readyFix, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emitAt(8, OUTSIDE);
    await vi.advanceTimersByTimeAsync(5_000);
    emitAt(25, INSIDE);
    expect(readyFix()).toMatchObject({ latitude: INSIDE, accuracy: 25 });
    stop();
  });

  it('a fresh reading replaces an older, sharper one instead of being ignored', async () => {
    const { getBestLocation, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emitAt(8, OUTSIDE);
    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    const result = getBestLocation({ useReadyFix: false });
    emitAt(40, INSIDE);
    await vi.advanceTimersByTimeAsync(7_000);
    await expect(result).resolves.toMatchObject({ latitude: INSIDE, accuracy: 40 });
  });

  it('a very rough reading does not throw away a sharp one from a moment ago', async () => {
    const { readyFix, startGpsWarmup } = await import('./geo');
    const stop = startGpsWarmup();
    emitAt(10, INSIDE);
    await vi.advanceTimersByTimeAsync(2_000);
    emitAt(900, OUTSIDE); // a one-off Wi-Fi/cell estimate
    expect(readyFix()).toMatchObject({ latitude: INSIDE, accuracy: 10 });
    stop();
  });
});
