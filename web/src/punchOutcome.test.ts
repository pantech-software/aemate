import { describe, expect, it } from 'vitest';
import { classifyPunchFailure } from './punchOutcome';
import { ApiError, SessionExpiredError, SessionRefreshUnavailableError } from './session';

const sent = { sent: true, usedKeptPosition: false };
const kept = { sent: true, usedKeptPosition: true };
const saved = { punchIn: { timestamp: '2026-12-14T04:20:00Z' } };

describe('what a failed punch means', () => {
  it('a duplicate that carries the saved punch is shown as recorded', () => {
    expect(classifyPunchFailure(new ApiError('already', 409, 'ALREADY_PUNCHED_IN', { attendance: saved }), 'PUNCH_IN', sent)).toBe('already-saved');
    // ...but only for the punch that was asked for.
    expect(classifyPunchFailure(new ApiError('already', 409, 'ALREADY_PUNCHED_OUT', { attendance: saved }), 'PUNCH_OUT', sent)).toBe('not-saved');
    expect(classifyPunchFailure(new ApiError('not in', 409, 'NOT_PUNCHED_IN', {}), 'PUNCH_OUT', sent)).toBe('not-saved');
    // Refusals that carry a record are not "already saved": nothing new was recorded.
    expect(classifyPunchFailure(new ApiError('too soon', 409, 'PUNCH_OUT_TOO_SOON', { attendance: saved }), 'PUNCH_OUT', sent)).toBe('not-saved');
  });

  it('a lost answer or a server error means: ask the server, never assume either way', () => {
    expect(classifyPunchFailure(new Error('Cannot reach the server.'), 'PUNCH_IN', sent)).toBe('check-server');
    expect(classifyPunchFailure(new ApiError('Internal server error', 500), 'PUNCH_IN', sent)).toBe('check-server');
    expect(classifyPunchFailure(new ApiError('starting', 503, 'SERVER_STARTING'), 'PUNCH_OUT', sent)).toBe('check-server');
  });

  it('nothing to check when the punch never left the phone', () => {
    expect(classifyPunchFailure(new Error('Location is blocked'), 'PUNCH_IN', { sent: false, usedKeptPosition: false })).toBe('not-saved');
  });

  it('a session problem is a refusal, not a lost punch', () => {
    expect(classifyPunchFailure(new SessionExpiredError(), 'PUNCH_IN', sent)).toBe('not-saved');
    expect(classifyPunchFailure(new SessionRefreshUnavailableError(), 'PUNCH_IN', sent)).toBe('not-saved');
  });

  it('retries with a fresh GPS reading only when a kept position was rejected for its location', () => {
    expect(classifyPunchFailure(new ApiError('outside', 422, 'OUTSIDE_ALLOWED_RADIUS'), 'PUNCH_IN', kept)).toBe('retry-fresh-location');
    expect(classifyPunchFailure(new ApiError('weak', 422, 'GPS_ACCURACY_TOO_LOW'), 'PUNCH_IN', kept)).toBe('retry-fresh-location');
    expect(classifyPunchFailure(new ApiError('outside', 422, 'OUTSIDE_ALLOWED_RADIUS'), 'PUNCH_IN', sent)).toBe('not-saved');
    expect(classifyPunchFailure(new ApiError('office', 422, 'OFFICE_NOT_CONFIGURED'), 'PUNCH_IN', kept)).toBe('not-saved');
  });
});
