import { describe, expect, it } from 'vitest';
import { businessDate, businessMonth } from '../src/time.js';

// Default business timezone is Asia/Kolkata (UTC+05:30).
describe('business calendar date', () => {
  it('uses the IST date just after local midnight, when UTC is still on the previous day', () => {
    expect(businessDate(new Date('2026-11-26T19:00:00Z'))).toBe('2026-11-27'); // 00:30 IST
  });

  it('uses the IST date late in the evening', () => {
    expect(businessDate(new Date('2026-11-27T18:29:00Z'))).toBe('2026-11-27'); // 23:59 IST
  });

  it('rolls the month over at IST midnight', () => {
    expect(businessMonth(new Date('2026-11-30T18:45:00Z'))).toBe('2026-12'); // 00:15 IST on 1 Dec
  });
});
