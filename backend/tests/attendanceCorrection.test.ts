import { describe, expect, it } from 'vitest';
import { buildAttendanceCorrection } from '../src/services/attendanceCorrection.js';

describe('super-admin attendance correction', () => {
  it('recalculates working minutes and retains existing punch metadata', () => {
    const result = buildAttendanceCorrection(
      { date: '2026-11-23', punchIn: { locationName: 'HQ' }, punchOut: { locationName: 'HQ' } },
      { punchInAt: '2026-11-23T04:30:00.000Z', punchOutAt: '2026-11-23T13:00:00.000Z' },
      'super@example.com',
      new Date('2026-11-23T14:00:00.000Z')
    );
    expect(result.totalWorkingMinutes).toBe(510);
    expect(result.status).toBe('PRESENT');
    expect(result.punchIn?.locationName).toBe('HQ');
    expect(result.punchIn?.verificationMode).toBe('MANUAL_SUPER_ADMIN');
  });

  it('supports clearing both punches', () => {
    const result = buildAttendanceCorrection(
      { date: '2026-11-23', punchIn: { timestamp: new Date() }, punchOut: { timestamp: new Date() }, status: 'PRESENT' },
      { punchInAt: null, punchOutAt: null },
      'super@example.com'
    );
    expect(result.punchIn).toBeUndefined();
    expect(result.punchOut).toBeUndefined();
    expect(result.status).toBe('ABSENT');
  });

  it('rejects an impossible time range', () => {
    expect(() => buildAttendanceCorrection(
      { date: '2026-11-23' },
      { punchInAt: '2026-11-23T13:00:00.000Z', punchOutAt: '2026-11-23T04:30:00.000Z' },
      'super@example.com'
    )).toThrow('Punch-out must be after punch-in');
  });
});
