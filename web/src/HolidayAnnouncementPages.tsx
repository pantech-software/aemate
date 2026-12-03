import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker } from './DatePicker';
import { SearchSelect } from './SearchSelect';
import { readCached, type Session } from './session';
import { businessDate, formatDate, formatDateTime, istInputToIso, isoToIstInput } from './dates';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';
import { markAnnouncementSeen, OPEN_ANNOUNCEMENT_EVENT, takeAnnouncementToOpen } from './NotificationBell';
import { PushPrompt } from './PushPrompt';

type Props = { session: Session; onLogout: () => void; onNavigate: (page: any) => void; api: (path: string, init?: RequestInit, session?: Session) => Promise<any>; Shell?: any };

const DAY_MS = 86_400_000;
const dayCount = (start: string, end: string) => Math.max(1, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1);
const holidayDates = (start: string, end: string) => start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
const daysLabel = (start: string, end: string) => { const days = dayCount(start, end); return `${days} day${days === 1 ? '' : 's'}`; };
function untilLabel(start: string, today: string) {
  const days = Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
  return days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** Calendar-style date badge. */
function DateBadge({ ymd }: { ymd: string }) {
  const date = new Date(`${ymd}T00:00:00Z`);
  return <div className="date-badge" aria-hidden="true">
    <span>{date.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })}</span>
    <strong>{date.getUTCDate()}</strong>
  </div>;
}

function HolidayItem({ holiday, today, children }: { holiday: any; today: string; children?: React.ReactNode }) {
  const ongoing = holiday.startDate <= today && holiday.endDate >= today;
  const past = holiday.endDate < today;
  return <li className={`holiday-item${past ? ' past' : ''}`}>
    <DateBadge ymd={holiday.startDate} />
    <div className="holiday-body">
      <strong>{holiday.title}</strong>
      <span className="muted">{holidayDates(holiday.startDate, holiday.endDate)} · {daysLabel(holiday.startDate, holiday.endDate)}</span>
      {holiday.description && <span className="holiday-desc">{holiday.description}</span>}
    </div>
    <div className="holiday-side">
      {children ?? (ongoing ? <span className="tag tag-good">Today</span> : past ? <span className="tag tag-muted">Done</span> : <span className="tag">{untilLabel(holiday.startDate, today)}</span>)}
    </div>
  </li>;
}

// ---- employee: holidays ---------------------------------------------------

export function EmployeeHolidayPage({ session, api }: Props) {
  const [items, setItems] = useState<any[]>(() => readCached('/employee/holidays') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/employee/holidays') !== undefined);
  const [error, setError] = useState('');
  const [showPast, setShowPast] = useState(false);
  useEffect(() => { void api('/employee/holidays', {}, session).then(list => setItems(list ?? [])).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);

  const today = businessDate();
  const upcoming = useMemo(() => items.filter(item => item.endDate >= today), [items, today]);
  const past = useMemo(() => items.filter(item => item.endDate < today).reverse(), [items, today]);
  const next = upcoming[0];

  return <Shell title="Holidays" session={session}>
    <PageHeader eyebrow="CALENDAR" title="Holidays" subtitle="Company holidays for your office and department." />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    {next && <div className="card next-holiday">
      <DateBadge ymd={next.startDate} />
      <div>
        <p className="eyebrow">{next.startDate <= today ? 'HOLIDAY TODAY' : 'NEXT HOLIDAY'}</p>
        <h2>{next.title}</h2>
        <p className="muted">{holidayDates(next.startDate, next.endDate)} · {daysLabel(next.startDate, next.endDate)}{next.startDate > today ? ` · ${untilLabel(next.startDate, today).toLowerCase()}` : ''}</p>
      </div>
    </div>}

    <div className="card">
      <div className="card-head"><h2>Upcoming</h2>{loaded && <span className="muted">{upcoming.length} holiday{upcoming.length === 1 ? '' : 's'}</span>}</div>
      {!loaded ? <Empty>Loading…</Empty> : upcoming.length ? <ul className="holiday-list">{upcoming.map(item => <HolidayItem key={item._id} holiday={item} today={today} />)}</ul> : <Empty>No upcoming holidays have been announced yet.</Empty>}
    </div>

    {past.length > 0 && <div className="card">
      <div className="card-head"><h2>Past holidays</h2><button className="small" onClick={() => setShowPast(!showPast)}>{showPast ? 'Hide' : `Show ${past.length}`}</button></div>
      {showPast && <ul className="holiday-list">{past.map(item => <HolidayItem key={item._id} holiday={item} today={today} />)}</ul>}
    </div>}
  </Shell>;
}

// ---- employee: announcements ----------------------------------------------

// Announcements are scheduled by date (India time). A later "Show from" date goes out at 9:00 am that day, so the
// phone notification arrives at the start of the working day; today (or empty) means as soon as it is published.
// "Hide after" keeps it up until the end of that day.
const SHOW_TIME = '09:00';
function scheduleTimes(showFrom?: string, hideAfter?: string) {
  return {
    publishAt: showFrom && showFrom > businessDate() ? istInputToIso(`${showFrom}T${SHOW_TIME}`) : undefined,
    expiresAt: hideAfter ? istInputToIso(`${hideAfter}T23:59`) : undefined
  };
}
function scheduleHint(showFrom?: string, hideAfter?: string) {
  const start = showFrom && showFrom > businessDate() ? `Goes out on ${formatDate(showFrom)} at 9:00 am` : 'Goes out as soon as you publish';
  const end = hideAfter ? `, and is shown until the end of ${formatDate(hideAfter)}.` : ', and stays until you archive it.';
  return start + end;
}

export function EmployeeAnnouncementPage({ session, api }: Props) {
  const [items, setItems] = useState<any[]>(() => readCached('/employee/announcements') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/employee/announcements') !== undefined);
  const [selected, setSelected] = useState<any>(null);
  const [openedNow, setOpenedNow] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { void api('/employee/announcements', {}, session).then(list => setItems(list ?? [])).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);
  // Open the announcement picked from the bell in the top bar.
  useEffect(() => {
    if (!loaded) return;
    const openRequested = () => { const id = takeAnnouncementToOpen(); const item = id && items.find(entry => entry._id === id); if (item) void open(item); };
    openRequested();
    window.addEventListener(OPEN_ANNOUNCEMENT_EVENT, openRequested);
    return () => window.removeEventListener(OPEN_ANNOUNCEMENT_EVENT, openRequested);
  }, [loaded, items]);

  const open = async (item: any) => {
    setSelected(item);
    markAnnouncementSeen(item._id);
    if (item.readAt) return;
    setOpenedNow(current => [...current, item._id]);
    setItems(current => current.map(entry => entry._id === item._id ? { ...entry, readAt: new Date().toISOString() } : entry));
    try { await api(`/employee/announcements/${item._id}/read`, { method: 'PATCH' }, session); } catch { /* read receipts are best-effort */ }
  };
  const unread = items.filter(item => !item.readAt).length;
  // Notices read during this visit stay under "New" until the page is opened again, so the list does not jump around.
  const fresh = items.filter(item => !item.readAt || openedNow.includes(item._id));
  const earlier = items.filter(item => item.readAt && !openedNow.includes(item._id));
  const card = (item: any) => <li key={item._id}>
    <button type="button" className={`notice-card${item.readAt ? '' : ' unread'}`} onClick={() => void open(item)} aria-label={`${item.readAt ? '' : 'New: '}${item.title}`}>
      <span className="notice-icon" aria-hidden="true"><MegaphoneIcon /></span>
      <span className="notice-main">
        <span className="notice-top"><strong className="notice-title">{item.title}</strong>{!item.readAt && <span className="notice-new">New</span>}</span>
        <span className="notice-preview">{item.body}</span>
        <small className="notice-date" title={formatDateTime(item.publishAt ?? item.createdAt)}>{relativeDate(item.publishAt ?? item.createdAt)}</small>
      </span>
      <svg className="notice-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
    </button>
  </li>;

  return <Shell title="Announcements" session={session}>
    <PageHeader eyebrow="OFFICE NEWS" title="Announcements" subtitle={!loaded ? 'Notices from the office.' : unread ? `You have ${unread} new notice${unread === 1 ? '' : 's'}.` : items.length ? 'You are all caught up.' : 'Notices from the office.'} />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <PushPrompt session={session} />
    {!loaded ? <div className="card"><Empty>Loading…</Empty></div>
      : !items.length ? <div className="card notice-empty"><span className="notice-icon big" aria-hidden="true"><MegaphoneIcon /></span><strong>No announcements yet</strong><p className="muted">Notices from the office will appear here, and the bell at the top will tell you when a new one arrives.</p></div>
      : <>
        {fresh.length > 0 && <section className="notice-group"><h2 className="notice-group-title">New</h2><ul className="notice-list">{fresh.map(card)}</ul></section>}
        {earlier.length > 0 && <section className="notice-group"><h2 className="notice-group-title">{fresh.length ? 'Earlier' : 'All notices'}</h2><ul className="notice-list">{earlier.map(card)}</ul></section>}
      </>}
    {selected && <Modal eyebrow="Announcement" title={selected.title} onClose={() => setSelected(null)}>
      <div className="notice-view">
        <div className="notice-meta">
          <span title={formatDateTime(selected.publishAt ?? selected.createdAt)}><ClockIcon />Posted {relativeDate(selected.publishAt ?? selected.createdAt).replace(/^(Today|Yesterday)/, match => match.toLowerCase())}</span>
          {selected.expiresAt && <span><CalendarIcon />Until {formatDate(isoToIstInput(selected.expiresAt).slice(0, 10), { weekday: false })}</span>}
        </div>
        <div className="notice-body">{selected.body}</div>
        <button className="primary notice-done" onClick={() => setSelected(null)}>Done</button>
      </div>
    </Modal>}
  </Shell>;
}

const ClockIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
const CalendarIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>;
const MegaphoneIcon = () => <svg viewBox="0 0 24 24"><path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></svg>;

/** "Today, 10:00 am", "Yesterday, 4:30 pm", the weekday within a week, otherwise the full date (India time). */
function relativeDate(value: string) {
  if (!value) return '--';
  const when = new Date(value);
  const time = when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  const day = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const daysAgo = Math.round((Date.parse(day(new Date())) - Date.parse(day(when))) / 86_400_000);
  if (daysAgo === 0) return `Today, ${time}`;
  if (daysAgo === 1) return `Yesterday, ${time}`;
  if (daysAgo > 1 && daysAgo < 7) return `${when.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' })}, ${time}`;
  return formatDateTime(value);
}

/** True when a text is mostly capital letters (hard to read in a notice). */
const shouting = (text = '') => { const letters = text.replace(/[^A-Za-z]/g, ''); return letters.length >= 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7; };

/** Admin: what the phone notification for a published announcement reached. */
function PushOutcome({ item }: { item: any }) {
  const stats = item.pushStats;
  const scheduled = item.publishAt && new Date(item.publishAt) > new Date();
  const text = scheduled ? 'Phone notification will be sent at the scheduled time'
    : !item.pushSentAt ? 'Phone notification is being sent…'
    : stats?.skipped === 'TOO_OLD' ? 'No phone notification (published before notifications were on)'
    : !stats ? `Phone notification sent ${formatDateTime(item.pushSentAt)}`
    : !stats.devices ? `Phone notification: none of the ${stats.employees} employee${stats.employees === 1 ? '' : 's'} have notifications on yet`
    : `Phone notification sent to ${stats.delivered} of ${stats.devices} device${stats.devices === 1 ? '' : 's'} · ${stats.employees} employee${stats.employees === 1 ? '' : 's'} targeted${stats.failed ? ` · ${stats.failed} failed` : ''}`;
  const tone = stats?.failed ? 'warn-text' : stats?.delivered ? 'good' : 'muted';
  return <small className={`push-outcome ${tone}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 4.2 1.4 6 2.2 6.8a.5.5 0 0 1-.35.85H4.15a.5.5 0 0 1-.35-.85C4.6 16 6 14.2 6 10Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>{text}</small>;
}

// ---- admin: holidays -------------------------------------------------------

const STATUS_LABEL: Record<string, string> = { ACTIVE: 'Published', INACTIVE: 'Hidden', ARCHIVED: 'Archived', DRAFT: 'Draft', PUBLISHED: 'Published', EXPIRED: 'Expired' };
const statusTag = (status: string) => <span className={`tag ${status === 'ACTIVE' || status === 'PUBLISHED' ? 'tag-good' : status === 'DRAFT' ? 'tag-warn' : 'tag-muted'}`}>{STATUS_LABEL[status] ?? status}</span>;

export function AdminHolidayPage({ session, api }: Props) {
  const [holidays, setHolidays] = useState<any[]>(() => readCached('/admin/holidays') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/admin/holidays') !== undefined);
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = async () => { setHolidays((await api('/admin/holidays', {}, session)) ?? []); setLoaded(true); };
  useEffect(() => { void load().catch(e => { setError(e.message); setLoaded(true); }); }, []);

  const set = (patch: any) => setEditing({ ...editing, ...patch });
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    if (editing.endDate < editing.startDate) return setError('The end date cannot be before the start date.');
    setSaving(true);
    try {
      const body = JSON.stringify({ title: editing.title.trim(), description: (editing.description ?? '').trim(), startDate: editing.startDate, endDate: editing.endDate, status: editing.status ?? 'ACTIVE', officeIds: editing.officeIds ?? [], departments: editing.departments ?? [] });
      await api(editing._id ? `/admin/holidays/${editing._id}` : '/admin/holidays', { method: editing._id ? 'PATCH' : 'POST', body }, session);
      setMessage(editing._id ? 'Holiday updated.' : 'Holiday added. Employees can see it now.');
      setEditing(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  const archive = async (holiday: any) => {
    if (!await confirmDialog({ title: `Archive “${holiday.title}”?`, message: 'Employees will no longer see this holiday, and the day will count as a normal working day.', confirmLabel: 'Archive holiday', danger: true })) return;
    try { await api(`/admin/holidays/${holiday._id}`, { method: 'DELETE' }, session); setMessage('Holiday archived.'); await load(); } catch (e) { setError((e as Error).message); }
  };

  const today = businessDate();
  const visible = holidays.filter(item => !search.trim() || item.title.toLowerCase().includes(search.trim().toLowerCase()));

  return <Shell title="Holidays" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Holidays" subtitle="Published holidays are shown to employees and are not counted as absences." actions={<button className="primary" onClick={() => setEditing({ title: '', description: '', startDate: today, endDate: today, status: 'ACTIVE' })}>Add holiday</button>} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <div className="card">
      <div className="card-head"><h2>Holiday list</h2><input className="search-input" type="search" placeholder="Search holidays" value={search} onChange={event => setSearch(event.target.value)} /></div>
      {!loaded ? <Empty>Loading…</Empty> : visible.length ? <ul className="holiday-list">{visible.map(holiday => <HolidayItem key={holiday._id} holiday={holiday} today={today}>
        {statusTag(holiday.status)}
        <span className="row-actions">
          <button className="small" onClick={() => setEditing({ ...holiday })}>Edit</button>
          {holiday.status !== 'ARCHIVED' && <button className="small danger" onClick={() => void archive(holiday)}>Archive</button>}
        </span>
      </HolidayItem>)}</ul> : <Empty>{search ? 'No holidays match your search.' : 'No holidays yet. Use “Add holiday” to create one.'}</Empty>}
    </div>

    {editing && <Modal eyebrow="HOLIDAY" title={editing._id ? 'Edit holiday' : 'Add holiday'} onClose={() => setEditing(null)}>
      <form className="form-grid" onSubmit={save}>
        <div className="span-all"><Notice kind="error">{error}</Notice></div>
        <label className="span-all">Holiday name<input required minLength={2} value={editing.title} onChange={event => set({ title: event.target.value })} placeholder="Diwali" /></label>
        <label>Start date<DatePicker label="Start date" required value={editing.startDate} onChange={value => set({ startDate: value, endDate: !editing.endDate || editing.endDate < value ? value : editing.endDate })} /></label>
        <label>End date<DatePicker label="End date" required min={editing.startDate} rangeStart={editing.startDate} value={editing.endDate} onChange={value => set({ endDate: value })} /></label>
        <label className="span-all">Note (optional)<input value={editing.description ?? ''} onChange={event => set({ description: event.target.value })} placeholder="Office closed" /></label>
        <label className="span-all">Visibility<SearchSelect label="Visibility" value={editing.status ?? 'ACTIVE'} onChange={value => set({ status: value })} options={[{ value: 'ACTIVE', label: 'Published — employees can see it' }, { value: 'INACTIVE', label: 'Hidden — only admins can see it' }]} /></label>
        <div className="form-actions span-all"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editing._id ? 'Save changes' : 'Add holiday'}</button></div>
      </form>
    </Modal>}
  </Shell>;
}

// ---- admin: announcements --------------------------------------------------

export function AdminAnnouncementPage({ session, api }: Props) {
  const [items, setItems] = useState<any[]>(() => readCached('/admin/announcements') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/admin/announcements') !== undefined);
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [reach, setReach] = useState<any>(() => readCached('/admin/push/reach') ?? null);
  const load = async () => {
    const list = (await api(`/admin/announcements${status ? `?status=${status}` : ''}`, {}, session)) ?? [];
    setItems(list); setLoaded(true);
    api('/admin/push/reach', {}, session).then(setReach).catch(() => setReach(null));
  };
  // Just published: the phone notification goes out within seconds; show its result when it is in.
  useEffect(() => {
    const now = new Date();
    if (!items.some(item => item.status === 'PUBLISHED' && !item.pushStats && (!item.publishAt || new Date(item.publishAt) <= now) && (!item.expiresAt || new Date(item.expiresAt) > now))) return;
    const timer = window.setTimeout(() => void load().catch(() => undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [items]);
  useEffect(() => { void load().catch(e => { setError(e.message); setLoaded(true); }); }, [status]);

  const set = (patch: any) => setEditing({ ...editing, ...patch });
  const save = async (publishNow: boolean) => {
    setError(''); setMessage('');
    if (!editing.title?.trim() || !editing.body?.trim()) return setError('Add a title and a message.');
    setSaving(true);
    try {
      const { publishAt, expiresAt } = scheduleTimes(editing.publishAt, editing.expiresAt);
      if (publishAt && expiresAt && expiresAt <= publishAt) return setError('“Hide after” must be on or after “Show from”.');
      const body = JSON.stringify({ title: editing.title.trim(), body: editing.body.trim(), publishAt, expiresAt, officeIds: [], departments: [], targetRoles: ['EMPLOYEE'], status: 'DRAFT' });
      const saved = await api(editing._id ? `/admin/announcements/${editing._id}` : '/admin/announcements', { method: editing._id ? 'PATCH' : 'POST', body }, session);
      if (publishNow) await api(`/admin/announcements/${saved._id ?? editing._id}/publish`, { method: 'POST' }, session);
      setMessage(!publishNow ? 'Draft saved.' : publishAt ? `Announcement scheduled: employees will see it on ${formatDate(editing.publishAt)} at 9:00 am.` : 'Announcement published. Employees can see it now.');
      setEditing(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  const action = async (item: any, verb: 'publish' | 'archive') => {
    if (verb === 'archive' && !await confirmDialog({ title: `Archive “${item.title}”?`, message: 'Employees will no longer see this announcement.', confirmLabel: 'Archive', danger: true })) return;
    try { await api(`/admin/announcements/${item._id}/${verb}`, { method: 'POST' }, session); setMessage(verb === 'publish' ? 'Announcement published.' : 'Announcement archived.'); await load(); } catch (e) { setError((e as Error).message); }
  };

  return <Shell title="Announcements" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Announcements" subtitle="Write a notice, then publish it to all employees." actions={<button className="primary" onClick={() => setEditing({ title: '', body: '', publishAt: '', expiresAt: '' })}>New announcement</button>} />
    {reach && <p className={`push-reach ${reach.webPushConfigured ? 'muted' : 'warn-text'}`}>{!reach.webPushConfigured ? 'Phone notifications for the web app are off: set the VAPID keys on the server. ' : ''}Phone notifications reach {reach.employeesReachable} of {reach.activeEmployees} active employee{reach.activeEmployees === 1 ? '' : 's'} ({reach.devices} device{reach.devices === 1 ? '' : 's'}: {reach.webDevices} web, {reach.appDevices} app).</p>}
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <div className="card">
      <div className="card-head"><h2>All announcements</h2><div className="select-inline"><SearchSelect label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, { value: 'DRAFT', label: 'Drafts' }, { value: 'PUBLISHED', label: 'Published' }, { value: 'ARCHIVED', label: 'Archived' }, { value: 'EXPIRED', label: 'Expired' }]} /></div></div>
      {!loaded ? <Empty>Loading…</Empty> : items.length ? <ul className="announcement-list">{items.map(item => <li key={item._id} className="announcement-admin">
        <div className="announcement-text">
          <strong>{item.title}</strong>
          <span className="muted">{item.body.length > 160 ? `${item.body.slice(0, 160)}…` : item.body}</span>
          <small className="muted">{item.status === 'DRAFT' ? (item.publishAt ? `Scheduled for ${formatDateTime(item.publishAt)}` : `Created ${formatDateTime(item.createdAt)}`) : `Published ${formatDateTime(item.publishAt)}`}{item.expiresAt ? ` · shown until ${formatDate(isoToIstInput(item.expiresAt).slice(0, 10))}` : ''}</small>
          {item.status === 'PUBLISHED' && <PushOutcome item={item} />}
        </div>
        <div className="announcement-side">
          {statusTag(item.status === 'PUBLISHED' && item.expiresAt && new Date(item.expiresAt) <= new Date() ? 'EXPIRED' : item.status)}
          <span className="row-actions">
            {item.status === 'DRAFT' && <><button className="small" onClick={() => setEditing({ ...item, publishAt: isoToIstInput(item.publishAt).slice(0, 10), expiresAt: isoToIstInput(item.expiresAt).slice(0, 10) })}>Edit</button><button className="small primary" onClick={() => void action(item, 'publish')}>Publish</button></>}
            {item.status === 'PUBLISHED' && <button className="small danger" onClick={() => void action(item, 'archive')}>Archive</button>}
          </span>
        </div>
      </li>)}</ul> : <Empty>{status ? 'Nothing with this status.' : 'No announcements yet. Use “New announcement” to write one.'}</Empty>}
    </div>

    {editing && <Modal eyebrow="ANNOUNCEMENT" title={editing._id ? 'Edit draft' : 'New announcement'} onClose={() => setEditing(null)} wide>
      <form className="form-grid" onSubmit={event => { event.preventDefault(); void save(true); }}>
        <div className="span-all"><Notice kind="error">{error}</Notice></div>
        <label className="span-all">Title<input required value={editing.title} onChange={event => set({ title: event.target.value })} placeholder="Office closed on Friday" /></label>
        <label className="span-all">Message<textarea required rows={6} value={editing.body} onChange={event => set({ body: event.target.value })} /></label>
        {(shouting(editing.title) || shouting(editing.body)) && <p className="span-all warn-text notice-caps">This is written in capital letters, which is harder to read on a phone. Normal sentence case works best.</p>}
        <label>Show from (optional)<DatePicker label="Show from" min={businessDate()} value={editing.publishAt ?? ''} onChange={value => set({ publishAt: value, expiresAt: editing.expiresAt && value && editing.expiresAt < value ? '' : editing.expiresAt })} /></label>
        <label>Hide after (optional)<DatePicker label="Hide after" min={editing.publishAt || businessDate()} value={editing.expiresAt ?? ''} onChange={value => set({ expiresAt: value })} /></label>
        <p className="hint span-all">{scheduleHint(editing.publishAt, editing.expiresAt)}</p>
        <div className="form-actions span-all">
          <button type="button" onClick={() => setEditing(null)}>Cancel</button>
          <button type="button" onClick={() => void save(false)} disabled={saving}>Save draft</button>
          <button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Publish'}</button>
        </div>
      </form>
    </Modal>}
  </Shell>;
}
