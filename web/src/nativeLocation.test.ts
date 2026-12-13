import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The phone app answers a { type: 'location', id } message with an 'ae-native-location' event (mobile/App.tsx).
let page: EventTarget & Record<string, any>;
let sent: any[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  sent = [];
  page = Object.assign(new EventTarget(), { setTimeout, clearTimeout, isSecureContext: true });
  vi.stubGlobal('window', page);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const inApp = () => Object.assign(page, { AENativeLocation: true, ReactNativeWebView: { postMessage: (text: string) => sent.push(JSON.parse(text)) } });
const answer = (detail: any) => page.dispatchEvent(Object.assign(new Event('ae-native-location'), { detail }));

describe('location from the phone app', () => {
  it('is not used in a browser or an older app build', async () => {
    const { hasNativeLocation, nativeLocation } = await import('./geo');
    expect(hasNativeLocation()).toBe(false);
    await expect(nativeLocation()).resolves.toBeNull();
  });

  it('passes on Android\'s fake-GPS flag so the server can refuse it', async () => {
    inApp();
    const { nativeLocation } = await import('./geo');
    const result = nativeLocation();
    expect(sent).toEqual([{ type: 'location', id: expect.any(String) }]);
    answer({ id: 'someone-else', ok: true, latitude: 1, longitude: 1, accuracy: 5 }); // another request's answer
    answer({ id: sent[0].id, ok: true, latitude: 22.5, longitude: 88.3, accuracy: 12, mocked: true });
    await expect(result).resolves.toEqual({ latitude: 22.5, longitude: 88.3, accuracy: 12, mocked: true });
  });

  it('falls back (null) when the app cannot read the location or does not answer', async () => {
    inApp();
    const { nativeLocation } = await import('./geo');
    const refused = nativeLocation();
    answer({ id: sent[0].id, ok: false });
    await expect(refused).resolves.toBeNull();
    const silent = nativeLocation(15_000);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(silent).resolves.toBeNull();
  });
});
