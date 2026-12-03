import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker, DateTimePicker } from './DatePicker';
import { SearchSelect } from './SearchSelect';
import type { Session } from './session';
import { businessDate, formatDate, formatDateTime, istInputToIso, isoToIstInput } from './dates';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';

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
  const [items, setItems] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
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

export function EmployeeAnnouncementPage({ session, api }: Props) {
  const [items, setItems] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { void api('/employee/announcements', {}, session).then(list => setItems(list ?? [])).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);

  const open = async (item: any) => {
    setSelected(item);
    if (item.readAt) return;
    setItems(current => current.map(entry => entry._id === item._id ? { ...entry, readAt: new Date().toISOString() } : entry));
    try { await api(`/employee/announcements/${item._id}/read`, { method: 'PATCH' }, session); } catch { /* read receipts are best-effort */ }
  };
  const unread = items.filter(item => !item.readAt).length;

  return <Shell title="Announcements" session={session}>
    <PageHeader eyebrow="OFFICE NEWS" title="Announcements" subtitle={unread ? `${unread} unread notice${unread === 1 ? '' : 's'}.` : 'Notices from the office.'} />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      {!loaded ? <Empty>Loading…</Empty> : items.length ? <ul className="announcement-list">{items.map(item => <li key={item._id}>
        <button type="button" className={`announcement-row${item.readAt ? '' : ' unread'}`} onClick={() => void open(item)}>
          <span className="announcement-dot" aria-hidden="true" />
          <span className="announcement-text">
            <strong>{item.title}</strong>
            <span className="muted">{item.body.length > 140 ? `${item.body.slice(0, 140)}…` : item.body}</span>
            <small className="muted">{formatDateTime(item.publishAt ?? item.createdAt)}</small>
          </span>
          {!item.readAt && <span className="tag">New</span>}
        </button>
      </li>)}</ul> : <Empty>No announcements right now.</Empty>}
    </div>
    {selected && <Modal eyebrow={formatDateTime(selected.publishAt ?? selected.createdAt)} title={selected.title} onClose={() => setSelected(null)}>
      <p className="announcement-body">{selected.body}</p>
      <div className="form-actions"><button className="primary" onClick={() => setSelected(null)}>Close</button></div>
    </Modal>}
  </Shell>;
}

// ---- admin: holidays -------------------------------------------------------

const STATUS_LABEL: Record<string, string> = { ACTIVE: 'Published', INACTIVE: 'Hidden', ARCHIVED: 'Archived', DRAFT: 'Draft', PUBLISHED: 'Published', EXPIRED: 'Expired' };
const statusTag = (status: string) => <span className={`tag ${status === 'ACTIVE' || status === 'PUBLISHED' ? 'tag-good' : status === 'DRAFT' ? 'tag-warn' : 'tag-muted'}`}>{STATUS_LABEL[status] ?? status}</span>;

export function AdminHolidayPage({ session, api }: Props) {
  const [holidays, setHolidays] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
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
  const [items, setItems] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => { setItems((await api(`/admin/announcements${status ? `?status=${status}` : ''}`, {}, session)) ?? []); setLoaded(true); };
  useEffect(() => { void load().catch(e => { setError(e.message); setLoaded(true); }); }, [status]);

  const set = (patch: any) => setEditing({ ...editing, ...patch });
  const save = async (publishNow: boolean) => {
    setError(''); setMessage('');
    if (!editing.title?.trim() || !editing.body?.trim()) return setError('Add a title and a message.');
    setSaving(true);
    try {
      const body = JSON.stringify({ title: editing.title.trim(), body: editing.body.trim(), publishAt: istInputToIso(editing.publishAt), expiresAt: istInputToIso(editing.expiresAt), officeIds: [], departments: [], targetRoles: ['EMPLOYEE'], status: 'DRAFT' });
      const saved = await api(editing._id ? `/admin/announcements/${editing._id}` : '/admin/announcements', { method: editing._id ? 'PATCH' : 'POST', body }, session);
      if (publishNow) await api(`/admin/announcements/${saved._id ?? editing._id}/publish`, { method: 'POST' }, session);
      setMessage(publishNow ? 'Announcement published. Employees can see it now.' : 'Draft saved.');
      setEditing(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  const action = async (item: any, verb: 'publish' | 'archive') => {
    if (verb === 'archive' && !await confirmDialog({ title: `Archive “${item.title}”?`, message: 'Employees will no longer see this announcement.', confirmLabel: 'Archive', danger: true })) return;
    try { await api(`/admin/announcements/${item._id}/${verb}`, { method: 'POST' }, session); setMessage(verb === 'publish' ? 'Announcement published.' : 'Announcement archived.'); await load(); } catch (e) { setError((e as Error).message); }
  };

  return <Shell title="Announcements" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Announcements" subtitle="Write a notice, then publish it to all employees." actions={<button className="primary" onClick={() => setEditing({ title: '', body: '', publishAt: '', expiresAt: '' })}>New announcement</button>} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <div className="card">
      <div className="card-head"><h2>All announcements</h2><div className="select-inline"><SearchSelect label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, { value: 'DRAFT', label: 'Drafts' }, { value: 'PUBLISHED', label: 'Published' }, { value: 'ARCHIVED', label: 'Archived' }, { value: 'EXPIRED', label: 'Expired' }]} /></div></div>
      {!loaded ? <Empty>Loading…</Empty> : items.length ? <ul className="announcement-list">{items.map(item => <li key={item._id} className="announcement-admin">
        <div className="announcement-text">
          <strong>{item.title}</strong>
          <span className="muted">{item.body.length > 160 ? `${item.body.slice(0, 160)}…` : item.body}</span>
          <small className="muted">{item.status === 'DRAFT' ? (item.publishAt ? `Scheduled for ${formatDateTime(item.publishAt)}` : `Created ${formatDateTime(item.createdAt)}`) : `Published ${formatDateTime(item.publishAt)}`}{item.expiresAt ? ` · expires ${formatDateTime(item.expiresAt)}` : ''}</small>
        </div>
        <div className="announcement-side">
          {statusTag(item.status === 'PUBLISHED' && item.expiresAt && new Date(item.expiresAt) <= new Date() ? 'EXPIRED' : item.status)}
          <span className="row-actions">
            {item.status === 'DRAFT' && <><button className="small" onClick={() => setEditing({ ...item, publishAt: isoToIstInput(item.publishAt), expiresAt: isoToIstInput(item.expiresAt) })}>Edit</button><button className="small primary" onClick={() => void action(item, 'publish')}>Publish</button></>}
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
        <label>Show from (optional)<DateTimePicker label="Show from" value={editing.publishAt ?? ''} onChange={value => set({ publishAt: value })} /></label>
        <label>Hide after (optional)<DateTimePicker label="Hide after" defaultTime="18:30" min={editing.publishAt ? editing.publishAt.slice(0, 10) : undefined} value={editing.expiresAt ?? ''} onChange={value => set({ expiresAt: value })} /></label>
        <p className="hint span-all">Times are India time. Leave “Show from” empty to show it as soon as it is published.</p>
        <div className="form-actions span-all">
          <button type="button" onClick={() => setEditing(null)}>Cancel</button>
          <button type="button" onClick={() => void save(false)} disabled={saving}>Save draft</button>
          <button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Publish'}</button>
        </div>
      </form>
    </Modal>}
  </Shell>;
}
