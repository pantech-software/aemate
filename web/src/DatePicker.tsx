import React, { useEffect, useMemo, useRef, useState } from 'react';
import { businessDate, businessMonth } from './dates';
import { isSheetLayout, useScrollLock } from './scrollLock';

/**
 * Date and month pickers that look the same in every browser, phone and the app.
 * Desktop: calendar pop-over under the field. Phones: bottom sheet.
 * Values use the API formats: "YYYY-MM-DD" (DatePicker), "YYYY-MM" (MonthPicker),
 * "YYYY-MM-DDTHH:mm" (DateTimePicker). All dates are calendar dates (no timezone maths).
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT_MONTHS = MONTHS.map(month => month.slice(0, 3));
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (value: number) => String(value).padStart(2, '0');
const toYmd = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
const parts = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return { y, m: m - 1, d }; };
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const validDate = (value?: string) => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
const validMonth = (value?: string) => Boolean(value && /^\d{4}-\d{2}$/.test(value));
export const formatPickedDate = (ymd: string) => { const { y, m, d } = parts(ymd); return `${WEEKDAY_NAMES[weekday(ymd)]}, ${d} ${SHORT_MONTHS[m]} ${y}`; };
const formatPickedMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };

const CalendarIcon = () => <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12.5" rx="2.5" /><path d="M3 8.5h14M7 2.75v3.5M13 2.75v3.5" /></svg>;
const Chevron = ({ dir }: { dir: 'left' | 'right' }) => <svg viewBox="0 0 20 20" aria-hidden="true"><path d={dir === 'left' ? 'M12.5 5l-5 5 5 5' : 'M7.5 5l5 5-5 5'} /></svg>;

/** Shared shell: trigger button + pop-over / bottom sheet, closing on outside tap or Esc. */
function PickerShell({ label, display, placeholder, open, setOpen, required, name, value, id, children, onKeyDown }: {
  label?: string; display?: string; placeholder: string; open: boolean; setOpen: (open: boolean) => void; required?: boolean; name?: string; value: string; id?: string; children: React.ReactNode; onKeyDown?: (event: React.KeyboardEvent) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
    if (open) onKeyDown?.(event);
  };
  return <div className={`picker${open ? ' open' : ''}`} ref={root} onKeyDown={keys}>
    <button type="button" id={id} className="picker-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={label ? `${label}${display ? `: ${display}` : ''}` : undefined} onClick={() => setOpen(!open)}>
      <CalendarIcon />
      <span className={display ? 'picker-value' : 'picker-placeholder'}>{display || placeholder}</span>
    </button>
    {/* Keeps native "required" validation working. */}
    {(required || name) && <input className="search-select-required" tabIndex={-1} aria-hidden="true" name={name} value={value} onChange={() => undefined} required={required} />}
    {open && <>
      <div className="search-select-backdrop" onClick={event => { event.preventDefault(); setOpen(false); }} />
      {/* Inside a <label>, clicks on non-input elements would re-trigger the button; preventDefault stops that. */}
      <div className="picker-panel" role="dialog" aria-label={label ?? placeholder} onClick={event => { if (!(event.target as HTMLElement).closest('input')) event.preventDefault(); }}>
        <div className="search-select-sheet-head"><strong>{label ?? placeholder}</strong><button type="button" className="icon-button" aria-label="Close" onClick={() => setOpen(false)}>×</button></div>
        {children}
      </div>
    </>}
  </div>;
}

export function DatePicker({ value, onChange, min, max, required, label, placeholder = 'Select a date', id, name, rangeStart, clearable = !required }: {
  value: string; onChange: (value: string) => void; min?: string; max?: string; required?: boolean; label?: string; placeholder?: string; id?: string; name?: string;
  /** Highlights the days from rangeStart to the value (e.g. a leave's "To" date). */
  rangeStart?: string; clearable?: boolean;
}) {
  const today = businessDate();
  const [open, setOpen] = useState(false);
  useScrollLock(open && isSheetLayout());
  const [view, setView] = useState<'days' | 'months'>('days');
  const initial = validDate(value) ? value : validDate(rangeStart) ? rangeStart! : today;
  const [cursor, setCursor] = useState(initial); // focused day
  const { y: viewYear, m: viewMonth } = parts(cursor);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => { if (open) { setView('days'); setCursor(validDate(value) ? value : validDate(rangeStart) && (!min || rangeStart! >= min) ? rangeStart! : clamp(today)); } }, [open]);
  useEffect(() => { if (open && view === 'days') grid.current?.querySelector<HTMLElement>(`[data-date="${cursor}"]`)?.focus({ preventScroll: true }); }, [cursor, open, view]);

  const disabled = (ymd: string) => Boolean((min && ymd < min) || (max && ymd > max));
  function clamp(ymd: string) { return min && ymd < min ? min : max && ymd > max ? max : ymd; }
  const choose = (ymd: string) => { if (disabled(ymd)) return; onChange(ymd); setOpen(false); };
  const moveMonth = (delta: number) => {
    const target = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    const day = Math.min(parts(cursor).d, daysIn(target.getUTCFullYear(), target.getUTCMonth()));
    setCursor(toYmd(target.getUTCFullYear(), target.getUTCMonth(), day));
  };

  const cells = useMemo(() => {
    const first = toYmd(viewYear, viewMonth, 1);
    const start = addDays(first, -weekday(first));
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
  }, [viewYear, viewMonth]);
  const weeks = cells.slice(35).every(day => parts(day).m !== viewMonth) ? cells.slice(0, 35) : cells;
  const low = rangeStart && validDate(value) ? (rangeStart < value ? rangeStart : value) : undefined;
  const high = rangeStart && validDate(value) ? (rangeStart < value ? value : rangeStart) : undefined;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (view !== 'days' || (event.target as HTMLElement).tagName === 'INPUT') return;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in step) { event.preventDefault(); setCursor(addDays(cursor, step[event.key])); }
    else if (event.key === 'PageUp') { event.preventDefault(); moveMonth(-1); }
    else if (event.key === 'PageDown') { event.preventDefault(); moveMonth(1); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(cursor); }
  };

  return <PickerShell label={label} display={validDate(value) ? formatPickedDate(value) : ''} placeholder={placeholder} open={open} setOpen={setOpen} required={required} name={name} value={value} id={id} onKeyDown={onKeyDown}>
    <div className="cal-head">
      <button type="button" className="cal-nav" aria-label={view === 'days' ? 'Previous month' : 'Previous year'} onClick={() => view === 'days' ? moveMonth(-1) : setCursor(toYmd(viewYear - 1, viewMonth, 1))}><Chevron dir="left" /></button>
      <button type="button" className="cal-title" aria-label="Choose month and year" onClick={() => setView(view === 'days' ? 'months' : 'days')}>{view === 'days' ? `${MONTHS[viewMonth]} ${viewYear}` : viewYear}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.5l5 5 5-5" /></svg></button>
      <button type="button" className="cal-nav" aria-label={view === 'days' ? 'Next month' : 'Next year'} onClick={() => view === 'days' ? moveMonth(1) : setCursor(toYmd(viewYear + 1, viewMonth, 1))}><Chevron dir="right" /></button>
    </div>
    {view === 'months' ? <div className="cal-months">{SHORT_MONTHS.map((name, month) => {
      const lastDay = toYmd(viewYear, month, daysIn(viewYear, month)); const firstDay = toYmd(viewYear, month, 1);
      const off = Boolean((min && lastDay < min) || (max && firstDay > max));
      return <button type="button" key={name} disabled={off} className={`cal-month${month === viewMonth ? ' selected' : ''}`} onClick={() => { setCursor(clamp(toYmd(viewYear, month, Math.min(parts(cursor).d, daysIn(viewYear, month))))); setView('days'); }}>{name}</button>;
    })}</div> : <>
      <div className="cal-weekdays" aria-hidden="true">{WEEKDAYS.map((day, index) => <span key={day} className={index === 0 ? 'sun' : ''}>{day}</span>)}</div>
      <div className="cal-grid" role="grid" ref={grid}>{weeks.map(day => {
        const outside = parts(day).m !== viewMonth;
        const classes = ['cal-day', outside && 'outside', day === today && 'today', day === value && 'selected', weekday(day) === 0 && 'sun', low && high && day >= low && day <= high && 'in-range', day === low && 'range-start', day === high && 'range-end'].filter(Boolean).join(' ');
        return <button type="button" key={day} data-date={day} className={classes} disabled={disabled(day)} tabIndex={day === cursor ? 0 : -1} aria-selected={day === value} aria-label={formatPickedDate(day)} onClick={() => choose(day)}>{parts(day).d}</button>;
      })}</div>
    </>}
    <div className="cal-foot">
      {clearable && value ? <button type="button" className="link-button" onClick={() => { onChange(''); setOpen(false); }}>Clear</button> : <span />}
      {!disabled(today) && <button type="button" className="link-button" onClick={() => choose(today)}>Today</button>}
    </div>
  </PickerShell>;
}

export function MonthPicker({ value, onChange, min, max, required, label, placeholder = 'Select a month', id, clearable = false }: {
  value: string; onChange: (value: string) => void; min?: string; max?: string; required?: boolean; label?: string; placeholder?: string; id?: string; clearable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useScrollLock(open && isSheetLayout());
  const [year, setYear] = useState(() => Number((validMonth(value) ? value : businessMonth()).slice(0, 4)));
  useEffect(() => { if (open) setYear(Number((validMonth(value) ? value : businessMonth()).slice(0, 4))); }, [open]);
  const thisMonth = businessMonth();
  const off = (ym: string) => Boolean((min && ym < min) || (max && ym > max));
  const choose = (ym: string) => { if (off(ym)) return; onChange(ym); setOpen(false); };
  return <PickerShell label={label} display={validMonth(value) ? formatPickedMonth(value) : ''} placeholder={placeholder} open={open} setOpen={setOpen} required={required} value={value} id={id}>
    <div className="cal-head">
      <button type="button" className="cal-nav" aria-label="Previous year" disabled={Boolean(min && `${year - 1}-12` < min)} onClick={() => setYear(year - 1)}><Chevron dir="left" /></button>
      <span className="cal-title static">{year}</span>
      <button type="button" className="cal-nav" aria-label="Next year" disabled={Boolean(max && `${year + 1}-01` > max)} onClick={() => setYear(year + 1)}><Chevron dir="right" /></button>
    </div>
    <div className="cal-months">{SHORT_MONTHS.map((name, index) => {
      const ym = `${year}-${pad(index + 1)}`;
      return <button type="button" key={name} disabled={off(ym)} className={`cal-month${ym === value ? ' selected' : ''}${ym === thisMonth ? ' today' : ''}`} onClick={() => choose(ym)}>{name}</button>;
    })}</div>
    <div className="cal-foot">
      {clearable && value ? <button type="button" className="link-button" onClick={() => { onChange(''); setOpen(false); }}>Clear</button> : <span />}
      {!off(thisMonth) && <button type="button" className="link-button" onClick={() => choose(thisMonth)}>This month</button>}
    </div>
  </PickerShell>;
}

/** Date + time ("YYYY-MM-DDTHH:mm"), e.g. punch corrections and announcement schedules. */
export function DateTimePicker({ value, onChange, label, min, max, required, defaultTime = '09:30' }: { value: string; onChange: (value: string) => void; label?: string; min?: string; max?: string; required?: boolean; defaultTime?: string }) {
  const date = value ? value.slice(0, 10) : '';
  const time = value ? value.slice(11, 16) : '';
  return <span className="datetime-picker">
    <DatePicker label={label ? `${label} date` : undefined} value={date} min={min} max={max} required={required} onChange={next => onChange(next ? `${next}T${time || defaultTime}` : '')} />
    <input type="time" aria-label={label ? `${label} time` : 'Time'} value={time} disabled={!date} onChange={event => onChange(date && event.target.value ? `${date}T${event.target.value}` : date ? `${date}T${defaultTime}` : '')} />
  </span>;
}
