// GPS capture for attendance — tuned for speed.
//
// 1. Warm-up: while the attendance screen is open, the phone keeps a GPS fix
//    ready in the background (startGpsWarmup). Tapping Punch then usually uses
//    that fix instantly instead of waiting for a cold GPS start.
// 2. Tiered acceptance: a precise reading (≤ 30 m) is used immediately; after a
//    couple of seconds a reasonable reading (≤ 75 m) is accepted; after ~6 s any
//    reading is used. Only high-accuracy (GPS) location is requested. The server
//    still decides inside/outside and rejects readings that are too rough.
// 3. Errors are translated into instructions people can act on.

export type Point = { latitude: number; longitude: number; accuracy: number };
type Fix = Point & { at: number };

export class LocationError extends Error {
  constructor(message: string, readonly reason: 'unsupported' | 'insecure' | 'denied' | 'unavailable' | 'timeout') { super(message); this.name = 'LocationError'; }
}

const MESSAGES = {
  unsupported: 'This browser cannot share your location. Please use Chrome or Safari, or the AE Global app.',
  insecure: 'Location only works on the secure (https) version of this site.',
  denied: 'Location access is blocked. Allow location for this app in your phone or browser settings, then try again.',
  unavailable: 'Your phone could not find your location. Turn on Location (GPS) and try again.',
  timeout: 'Could not get a GPS fix in time. Make sure Location is on, move near a window, and try again.'
} as const;

// Most laptops have no GPS chip: the browser gets their location from Windows, so they get laptop-specific help.
export const isDesktop = () => typeof navigator !== 'undefined' && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? '') && !(navigator as any).maxTouchPoints;
const DESKTOP_MESSAGES: Partial<Record<keyof typeof MESSAGES, string>> = {
  unavailable: 'This computer could not find its location. Turn on Windows location (Settings → Privacy & security → Location) and allow it for your browser, then try again.',
  timeout: 'This computer could not find its location in time. Turn on Windows location (Settings → Privacy & security → Location) and allow it for your browser, then try again.'
};
const message = (reason: keyof typeof MESSAGES) => (isDesktop() && DESKTOP_MESSAGES[reason]) || MESSAGES[reason];

const PRECISE_METERS = 30;
const ACCEPTABLE_METERS = 75;

function unsupportedReason(): LocationError | null {
  if (typeof window !== 'undefined' && window.isSecureContext === false) return new LocationError(message('insecure'), 'insecure');
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return new LocationError(message('unsupported'), 'unsupported');
  return null;
}
const toPoint = (position: GeolocationPosition): Point | null => {
  const { latitude, longitude, accuracy } = position.coords;
  return [latitude, longitude, accuracy].every(Number.isFinite) && accuracy > 0 ? { latitude, longitude, accuracy } : null;
};

// ---- background warm-up ---------------------------------------------------

let latestFix: Fix | null = null;
let warmupWatchIds: number[] = [];
let warmupUsers = 0;
let lastError: LocationError | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

function remember(point: Point) {
  const now = Date.now();
  // Prefer a newer reading unless it is much worse than a recent one.
  if (!latestFix || now - latestFix.at > 15_000 || point.accuracy <= latestFix.accuracy * 1.5) latestFix = { ...point, at: now };
  lastError = null;
  notify();
}

/** Keep a GPS fix ready while a screen needs it. Returns a stop function. */
export function startGpsWarmup(): () => void {
  if (unsupportedReason()) return () => undefined;
  warmupUsers++;
  if (!warmupWatchIds.length) {
    // High-accuracy (GPS) only.
    warmupWatchIds = [true].map(enableHighAccuracy => navigator.geolocation.watchPosition(
      position => { const point = toPoint(position); if (point) remember(point); },
      error => { if (error.code === error.PERMISSION_DENIED) { lastError = new LocationError(message('denied'), 'denied'); notify(); } },
      { enableHighAccuracy, maximumAge: 10_000, timeout: 30_000 }
    ));
  }
  return () => {
    warmupUsers = Math.max(0, warmupUsers - 1);
    if (warmupUsers === 0 && warmupWatchIds.length) { warmupWatchIds.forEach(id => navigator.geolocation.clearWatch(id)); warmupWatchIds = []; }
  };
}

/** The warmed-up fix if it is recent and accurate enough to use straight away. */
export function readyFix(maxAgeMs = 20_000, maxAccuracy = ACCEPTABLE_METERS): Point | null {
  if (!latestFix || Date.now() - latestFix.at > maxAgeMs || latestFix.accuracy > maxAccuracy) return null;
  const { latitude, longitude, accuracy } = latestFix;
  return { latitude, longitude, accuracy };
}

export type GpsStatus = { state: 'ready' | 'approximate' | 'searching' | 'denied' | 'unsupported'; accuracy?: number };
export function gpsStatus(): GpsStatus {
  const unsupported = unsupportedReason();
  if (unsupported) return { state: 'unsupported' };
  if (lastError?.reason === 'denied') return { state: 'denied' };
  const fix = readyFix(30_000, Number.POSITIVE_INFINITY);
  if (!fix) return { state: 'searching' };
  return { state: fix.accuracy <= 150 ? 'ready' : 'approximate', accuracy: Math.round(fix.accuracy) };
}
export function subscribeGps(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

// ---- on-demand reading ----------------------------------------------------

/**
 * Best location for a punch, as fast as possible: an instant warmed-up fix when
 * available, otherwise a fresh reading with tiered acceptance.
 */
export function getBestLocation({ preciseMeters = PRECISE_METERS, acceptableMeters = ACCEPTABLE_METERS, acceptAfterMs = 2_500, acceptAnyAfterMs = 6_000, maxWaitMs = isDesktop() ? 20_000 : 15_000, useReadyFix = true }: { preciseMeters?: number; acceptableMeters?: number; acceptAfterMs?: number; acceptAnyAfterMs?: number; maxWaitMs?: number; useReadyFix?: boolean } = {}): Promise<Point> {
  const unsupported = unsupportedReason();
  if (unsupported) return Promise.reject(unsupported);
  if (useReadyFix) {
    const ready = readyFix(20_000, acceptableMeters);
    if (ready) return Promise.resolve(ready);
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let best: Point | null = latestFix && Date.now() - latestFix.at < 60_000 ? { latitude: latestFix.latitude, longitude: latestFix.longitude, accuracy: latestFix.accuracy } : null;
    let settled = false;
    const watchIds: number[] = [];
    let failures = 0;
    const finish = (error?: LocationError) => {
      if (settled) return;
      settled = true;
      watchIds.forEach(id => navigator.geolocation.clearWatch(id));
      window.clearTimeout(deadline); window.clearTimeout(relax); window.clearTimeout(settle);
      if (best) { remember(best); resolve(best); }
      else reject(error ?? new LocationError(message('timeout'), 'timeout'));
    };
    const consider = () => {
      if (!best) return;
      if (best.accuracy <= preciseMeters) finish();
      else if (Date.now() - started >= acceptAfterMs && best.accuracy <= acceptableMeters) finish();
    };
    const deadline = window.setTimeout(() => finish(), maxWaitMs);
    const relax = window.setTimeout(consider, acceptAfterMs);
    // A rough reading rarely improves by waiting longer: send it and let the server decide.
    const settle = window.setTimeout(() => { if (best) finish(); }, Math.min(acceptAnyAfterMs, maxWaitMs));
    // High-accuracy (GPS) only.
    for (const enableHighAccuracy of [true]) {
      if (settled) break;
      watchIds.push(navigator.geolocation.watchPosition(
        position => {
          const point = toPoint(position);
          if (!point) return;
          if (!best || point.accuracy < best.accuracy) best = point;
          consider();
        },
        error => {
          if (error.code === error.PERMISSION_DENIED) return finish(new LocationError(message('denied'), 'denied'));
          if (error.code === error.POSITION_UNAVAILABLE && ++failures >= 1 && !best) return finish(new LocationError(message('unavailable'), 'unavailable'));
        },
        // A position up to 10 s old is fine for "am I at the office" and returns instantly when cached.
        { enableHighAccuracy, maximumAge: 10_000, timeout: maxWaitMs }
      ));
    }
  });
}
