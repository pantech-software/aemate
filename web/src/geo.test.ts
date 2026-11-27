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
