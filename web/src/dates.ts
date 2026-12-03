// All attendance, EOD, leave and payroll dates follow the company calendar
// (India Standard Time), regardless of the device's own timezone. This mirrors
// backend/src/time.ts.

export const BUSINESS_TIMEZONE = 'Asia/Kolkata';
// IST has no daylight saving, so a fixed offset is exact.
const BUSINESS_UTC_OFFSET = '+05:30';

const partsIn = (at: Date, options: Intl.DateTimeFormatOptions) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE, hourCycle: 'h23', ...options }).formatToParts(at);
  return (type: string) => parts.find(part => part.type === type)?.value ?? '';
};

/** Today's date (YYYY-MM-DD) in the business timezone. */
export function businessDate(at: Date = new Date()) {
  const get = partsIn(at, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export const businessMonth = (at: Date = new Date()) => businessDate(at).slice(0, 7);
export const businessHour = (at: Date = new Date()) => Number(partsIn(at, { hour: '2-digit' })('hour'));

export function greeting(at: Date = new Date()) {
  const hour = businessHour(at);
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

const valid = (value: unknown) => value !== null && value !== undefined && value !== '' && !Number.isNaN(new Date(value as string).getTime());

/** 10:05 AM */
export const formatTime = (value: unknown) => valid(value) ? new Date(value as string).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: BUSINESS_TIMEZONE }) : '--';
/** 27 Nov 2026, 10:05 AM */
export const formatDateTime = (value: unknown) => valid(value) ? new Date(value as string).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: BUSINESS_TIMEZONE }) : '--';
/** Calendar date string (YYYY-MM-DD) → "Fri, 27 Nov 2026". */
export function formatDate(ymd: string | undefined | null, options: { weekday?: boolean } = { weekday: true }) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return '--';
  return new Date(`${ymd.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { ...(options.weekday ? { weekday: 'short' } : {}), day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
/** YYYY-MM → "November 2026". */
export const formatMonth = (ym: string) => /^\d{4}-\d{2}$/.test(ym) ? new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ym;
/** 492 → "8h 12m" */
export function formatDuration(minutes: number | null | undefined) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
}
export const daysInMonth = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();

/** Value from <input type="datetime-local"> (entered as IST) → ISO timestamp. */
export const istInputToIso = (value: string) => value ? new Date(`${value}:00${BUSINESS_UTC_OFFSET}`).toISOString() : undefined;
/** ISO timestamp → value for <input type="datetime-local"> shown in IST. */
export function isoToIstInput(value: unknown) {
  if (!valid(value)) return '';
  const get = partsIn(new Date(value as string), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

// Reporting periods shared by Attendance and EOD reports.
export type Period = 'today' | 'week' | 'month' | 'day' | 'pick-month';
export const PERIOD_OPTIONS: Array<{ value: Period; label: string }> = [{ value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' }, { value: 'day', label: 'Pick a day' }, { value: 'pick-month', label: 'Pick a month' }];
export const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const monthEnd = (ym: string) => `${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`;
/** First and last date of a period (never after today), and the months it touches. */
export function periodRange(period: Period, pickedDay: string, pickedMonth: string) {
  const today = businessDate();
  const range = period === 'today' ? { from: today, to: today }
    : period === 'day' ? { from: pickedDay, to: pickedDay }
    // Monday to today; Sunday counts as the end of the week.
    : period === 'week' ? { from: addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today }
    : (() => { const month = period === 'month' ? businessMonth() : pickedMonth; const end = monthEnd(month); return { from: `${month}-01`, to: end < today ? end : today }; })();
  const months = Array.from(new Set([range.from.slice(0, 7), range.to.slice(0, 7)]));
  return { ...range, months, singleDay: range.from === range.to, wholeMonth: period === 'month' || period === 'pick-month' };
}

/** Extra LOP from late marks in a month (3 late = half day, 4+ = full day), as a short note. */
export const lateNote = (adjustment: number | undefined) => adjustment === 1 ? '= 1 day LOP' : adjustment === 0.5 ? '= ½ day LOP' : '';
