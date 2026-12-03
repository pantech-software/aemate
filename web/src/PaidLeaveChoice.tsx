import { formatMonth } from './dates';

/** Leave days between two dates, Sundays excluded (the same count the server stores). */
export function leaveDayCount(start: string, end: string) {
  if (!start || !end || end < start) return 0;
  let days = 0;
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) if (new Date(t).getUTCDay() !== 0) days++;
  return days;
}

const plural = (value: number, word: string) => `${value} ${word}${value === 1 ? '' : 's'}`;

/**
 * Lets the employee (or an admin on their behalf) decide whether a leave uses paid leave.
 * `available` is null before the paid leave policy starts, when leave is paid as before.
 */
export function PaidLeaveChoice({ available, month, days, checked, onChange, who }: { available: number | null | undefined; month: string; days: number; checked: boolean; onChange: (value: boolean) => void; who?: string }) {
  if (available === undefined) return <div className="paid-choice span-all muted">Checking paid leave balance…</div>;
  if (available === null) return null;
  const none = available <= 0;
  const paid = checked ? Math.min(days, available) : 0;
  const lop = days - paid;
  const owner = who ? `${who} has` : 'You have';
  return <div className={`paid-choice span-all${checked ? ' on' : ''}${none ? ' empty' : ''}`}>
    <div className="paid-choice-head">
      <div>
        <strong>{none ? `No paid leave left for ${formatMonth(month)}` : `${owner} ${plural(available, 'paid leave day')} left`}</strong>
        <small>{none ? 'This leave will be LOP (unpaid). Unused paid leave builds up by 1 day each month.' : `For ${formatMonth(month)}. Unused days carry forward to next month.`}</small>
      </div>
      <span className="paid-choice-count">{Math.max(0, available)}</span>
    </div>
    <label className="paid-choice-toggle">
      <input type="checkbox" checked={checked && !none} disabled={none} onChange={event => onChange(event.target.checked)} />
      <span>Use paid leave for this request</span>
    </label>
    {days > 0 && <p className="paid-choice-preview">
      {plural(days, 'day')} · <span className={paid ? "good" : "muted"}>{paid} paid</span> · <span className={lop ? 'bad' : 'muted'}>{lop} LOP</span>
      {checked && !none && lop > 0 && <small> Only {plural(available, 'day')} can be paid; the rest is LOP.</small>}
      {!checked && !none && <small> The paid leave is kept for later.</small>}
    </p>}
  </div>;
}

/** Short label for how a leave is paid. Older leave (no choice recorded) used paid leave automatically. */
export const paidLabel = (leave: any) => leave.leaveType === 'UNPAID' || leave.usePaidLeave === false ? <span className="tag tag-bad">Unpaid</span> : leave.usePaidLeave === true ? <span className="tag tag-good">Paid leave</span> : null;
