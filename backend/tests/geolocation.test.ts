import { describe, expect, it } from 'vitest';
import { haversineDistanceMeters, verifyGeofence } from '../src/services/geolocation.js';

describe('geolocation', () => {
  it('calculates a zero distance for identical coordinates', () => expect(haversineDistanceMeters({ latitude: 22, longitude: 88 }, { latitude: 22, longitude: 88 })).toBe(0));
  it('rejects inaccurate coordinates even inside the radius', () => expect(verifyGeofence({ latitude: 22, longitude: 88, accuracy: 250 }, { latitude: 22, longitude: 88, radiusMeters: 100 }, 100).locationVerified).toBe(false));
  it('accepts a reading inside the radius plus its GPS uncertainty', () => expect(verifyGeofence({ latitude: 22.000225, longitude: 88, accuracy: 40 }, { latitude: 22, longitude: 88, radiusMeters: 20 }, 100).locationVerified).toBe(true));
  it('rejects a reading beyond the radius plus its GPS uncertainty', () => expect(verifyGeofence({ latitude: 22.0009, longitude: 88, accuracy: 40 }, { latitude: 22, longitude: 88, radiusMeters: 20 }, 100).locationVerified).toBe(false));
  it('rejects non-finite coordinates before calculating distance', () => expect(() => haversineDistanceMeters({ latitude: Number.NaN, longitude: 88 }, { latitude: 22, longitude: 88 })).toThrow('Invalid coordinates'));
  it('rejects non-finite GPS accuracy', () => expect(() => verifyGeofence({ latitude: 22, longitude: 88, accuracy: Number.NaN }, { latitude: 22, longitude: 88, radiusMeters: 100 }, 100)).toThrow('Invalid geolocation data'));
});
