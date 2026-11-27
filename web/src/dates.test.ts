import { describe, expect, it } from 'vitest';
import { businessDate, formatDuration, greeting, istInputToIso, isoToIstInput } from './dates';

describe('IST calendar helpers', () => {
  it('returns the IST date when UTC is still on the previous day', () => {
    expect(businessDate(new Date('2026-11-26T19:00:00Z'))).toBe('2026-11-27'); // 00:30 IST
  });
  it('converts datetime-local values entered in IST to UTC and back', () => {
    expect(istInputToIso('2026-11-27T10:05')).toBe('2026-11-27T04:35:00.000Z');
    expect(isoToIstInput('2026-11-27T04:35:00.000Z')).toBe('2026-11-27T10:05');
    expect(istInputToIso('')).toBeUndefined();
    expect(isoToIstInput(null)).toBe('');
  });
  it('greets by IST time of day', () => {
    expect(greeting(new Date('2026-11-27T03:30:00Z'))).toBe('Good morning'); // 09:00 IST
    expect(greeting(new Date('2026-11-27T09:30:00Z'))).toBe('Good afternoon'); // 15:00 IST
    expect(greeting(new Date('2026-11-27T14:30:00Z'))).toBe('Good evening'); // 20:00 IST
  });
  it('formats durations as hours and minutes', () => {
    expect(formatDuration(492)).toBe('8h 12m');
    expect(formatDuration(-5)).toBe('0h 00m');
  });
});
