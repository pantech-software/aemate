// Business-calendar helpers.
//
// Attendance, EOD reports, leave and payroll are all keyed by a calendar date
// string (YYYY-MM-DD). That date must be the date in the company's timezone,
// not UTC: `new Date().toISOString().slice(0, 10)` returns the previous day for
// anything recorded between 00:00 and 05:30 IST.
//
// This module intentionally reads process.env directly instead of importing the
// validated env config, so pure calculation modules (and their unit tests) can
// use it without requiring database or JWT configuration.

export const BUSINESS_TIMEZONE = process.env.APP_TIMEZONE?.trim() || 'Asia/Kolkata';

const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar date (YYYY-MM-DD) in the business timezone. */
export function businessDate(at: Date = new Date()): string {
  const parts = dateFormatter.formatToParts(at);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Calendar month (YYYY-MM) in the business timezone. */
export function businessMonth(at: Date = new Date()): string {
  return businessDate(at).slice(0, 7);
}
