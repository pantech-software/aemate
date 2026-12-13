import { ApiError, SessionExpiredError, SessionRefreshUnavailableError } from './session';

export type PunchType = 'PUNCH_IN' | 'PUNCH_OUT';
export const punchField = (type: PunchType) => type === 'PUNCH_IN' ? 'punchIn' : 'punchOut';

// The server rejected the position itself, so nothing was saved and a fresh GPS reading may succeed.
const LOCATION_REJECTIONS = new Set(['OUTSIDE_ALLOWED_RADIUS', 'GPS_ACCURACY_TOO_LOW']);

/**
 * What a failed punch means, so the screen never claims a saved punch failed or a lost one succeeded:
 *  - 'already-saved': the server has this punch (double tap, another device, a retry after a lost answer).
 *  - 'retry-fresh-location': a kept GPS position was rejected; nothing was saved; try once with a fresh one.
 *  - 'check-server': the punch went out but no clear answer came back; it may or may not be saved: ask.
 *  - 'not-saved': a clear refusal (outside the office, not signed in, ...); show the server's reason.
 */
export function classifyPunchFailure(error: unknown, type: PunchType, context: { sent: boolean; usedKeptPosition: boolean }) {
  const alreadyCode = type === 'PUNCH_IN' ? 'ALREADY_PUNCHED_IN' : 'ALREADY_PUNCHED_OUT';
  if (error instanceof ApiError && error.status === 409 && error.code === alreadyCode && error.body?.attendance?.[punchField(type)]) return 'already-saved' as const;
  if (context.usedKeptPosition && error instanceof ApiError && error.status === 422 && LOCATION_REJECTIONS.has(error.code ?? '')) return 'retry-fresh-location' as const;
  // Signed out or the session could not be refreshed: the punch was refused before it was handled.
  if (error instanceof SessionExpiredError || error instanceof SessionRefreshUnavailableError) return 'not-saved' as const;
  if (context.sent && (!(error instanceof ApiError) || error.status >= 500)) return 'check-server' as const;
  return 'not-saved' as const;
}

/**
 * What the punch-in time means for the day, said when the punch is recorded, so a late punch-in that counts as
 * absent is not mistaken for a punch that was not recorded. The times follow the server's rule (punchInStatus).
 */
export function punchStatusNote(status: string | undefined) {
  if (status === 'LATE') return 'It counts as late (after 10:10).';
  if (status === 'HALF_DAY') return 'It counts as a half day (after 10:30).';
  if (status === 'ABSENT') return 'Punch-ins after 12:00 count as absent for the day; ask your admin if this needs correcting.';
  return '';
}
/** Punch-outs within this long after the punch-in ask "are you sure?" first. */
export const CONFIRM_PUNCH_OUT_WITHIN_MS = 60 * 60_000;
