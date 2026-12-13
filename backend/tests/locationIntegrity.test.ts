import { describe, expect, it } from 'vitest';
import { assessLocation, normalizeIp, onOfficeNetwork } from '../src/services/locationIntegrity.js';

const now = new Date('2026-12-14T04:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const OFFICE = { latitude: 22.5726123, longitude: 88.3639456 };

describe('location integrity', () => {
  it('a normal punch has no flags', () => {
    expect(assessLocation({ point: OFFICE, now, previous: [{ latitude: 22.5726171, longitude: 88.3639402, timestamp: ago(60 * 24) }] })).toEqual([]);
  });

  it('flags the phone\'s own mock-location report', () => {
    expect(assessLocation({ point: { ...OFFICE, mocked: true }, now, previous: [] })).toContain('MOCK_LOCATION');
  });

  it('flags exactly the same coordinates as an earlier day, but not the same cached fix seconds ago', () => {
    expect(assessLocation({ point: OFFICE, now, previous: [{ ...OFFICE, timestamp: ago(60 * 24) }] })).toEqual(['REUSED_COORDINATES']);
    expect(assessLocation({ point: OFFICE, now, previous: [{ ...OFFICE, timestamp: ago(1) }] })).toEqual([]);
  });

  it('flags impossible travel, not ordinary GPS jumps', () => {
    // 15 km away five minutes ago = 180 km in an hour... at 5 minutes that is 180 km/h; 30 km in 5 minutes is 360 km/h.
    expect(assessLocation({ point: OFFICE, now, previous: [{ latitude: OFFICE.latitude + 0.27, longitude: OFFICE.longitude, timestamp: ago(5) }] })).toEqual(['IMPOSSIBLE_TRAVEL']);
    expect(assessLocation({ point: OFFICE, now, previous: [{ latitude: OFFICE.latitude + 0.003, longitude: OFFICE.longitude, timestamp: ago(1) }] })).toEqual([]); // ~330 m jump
    expect(assessLocation({ point: OFFICE, now, previous: [{ latitude: OFFICE.latitude + 0.27, longitude: OFFICE.longitude, timestamp: ago(60 * 5) }] })).toEqual([]); // outside the window
  });

  it('checks the office network only when addresses are set', () => {
    expect(assessLocation({ point: OFFICE, now, previous: [], ip: '49.37.1.2', officeIps: [] })).toEqual([]);
    expect(assessLocation({ point: OFFICE, now, previous: [], ip: '::ffff:203.0.113.7', officeIps: ['203.0.113.7'] })).toEqual([]);
    expect(assessLocation({ point: OFFICE, now, previous: [], ip: '49.37.1.2', officeIps: ['203.0.113.7'] })).toEqual(['OFF_OFFICE_NETWORK']);
    expect(normalizeIp(' ::FFFF:10.0.0.1 ')).toBe('10.0.0.1');
  });

  it('matches IPv6 by the office network (/64), since every device on the Wi-Fi has its own address', () => {
    const office = ['2401:4900:1c3a:8f20:1111:2222:3333:4444'];
    expect(onOfficeNetwork('2401:4900:1c3a:8f20:aaaa:bbbb:cccc:dddd', office)).toBe(true);
    expect(onOfficeNetwork('2401:4900:1c3a:8f20::5', office)).toBe(true);
    expect(onOfficeNetwork('2401:4900:1c3a:8f21::5', office)).toBe(false);
    expect(onOfficeNetwork('2401:4900:1C3A:8F20:0:0:0:1', ['2401:4900:1c3a:8f20::'])).toBe(true);
    expect(onOfficeNetwork('203.0.113.7', office)).toBe(false);
    expect(onOfficeNetwork('203.0.113.8', ['203.0.113.7'])).toBe(false);
    expect(onOfficeNetwork('', ['203.0.113.7'])).toBe(false);
  });
});
