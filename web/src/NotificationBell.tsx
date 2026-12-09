import { useEffect, useRef, useState } from 'react';
import { api, type Session } from './session';
import { formatDateTime, formatMonth } from './dates';
import { PushPrompt } from './PushPrompt';
import { isSheetLayout, useScrollLock } from './scrollLock';
import { ANNOUNCEMENT_PUSH_EVENT } from './push';

// One shared list of the employee's notifications (announcements, published salary slips and offer letters), so every
// page's top bar shows the same unread count without fetching again on each navigation.
type Item = { _id: string; title: string; body: string; publishAt?: string; createdAt?: string; readAt?: string | null; kind?: 'announcement' | 'payslip' | 'offer-letter'; payrollId?: string };
let items: Item[] | null = null;
let loadedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

const OPEN_KEY = 'ae-open-announcement';
const REFRESH_MS = 60_000;

export function refreshAnnouncements(session: Session, force = false) {
  if (!force && items && Date.now() - loadedAt < REFRESH_MS) return Promise.resolve();
  if (inFlight) return inFlight;
  inFlight = Promise.all([
    api('/employee/announcements', {}, session),
    // Salary slips and offer letters are a bonus here: if they cannot load, announcements still show.
    api('/employee/payroll', {}, session).catch(() => []),
    api('/employee/offer-letters', {}, session).catch(() => [])
  ])
    .then(([announcements, slips, letters]: [Item[], any[], any[]]) => {
      items = [...(announcements ?? []).map(item => ({ ...item, kind: 'announcement' as const })), ...slipItems(slips ?? []), ...offerLetterItems(letters ?? [])]
        .sort((a, b) => new Date(b.publishAt ?? b.createdAt ?? 0).getTime() - new Date(a.publishAt ?? a.createdAt ?? 0).getTime());
      loadedAt = Date.now(); emit();
    })
    .catch(() => undefined)
    .finally(() => { inFlight = null; });
  return inFlight;
}

/** Published slips the employee was notified about become bell items (older slips, published before notifications existed, are left out). */
function slipItems(slips: any[]): Item[] {
  return slips.filter(slip => slip.employeeNotifiedAt).map(slip => ({
    _id: `payslip-${slip._id}`,
    payrollId: String(slip._id),
    kind: 'payslip',
    title: 'Salary slip ready',
    body: `Your salary slip for ${formatMonth(slip.period)} is ready to view and download.`,
    createdAt: slip.publishedAt ?? slip.employeeNotifiedAt,
    readAt: slip.employeeSeenAt ?? null
  }));
}

/** Offer letters shared with the employee become bell items. */
function offerLetterItems(letters: any[]): Item[] {
  return letters.map(letter => ({
    _id: `offer-letter-${letter._id}`,
    kind: 'offer-letter',
    title: 'Offer letter received',
    body: `${letter.title || 'Your offer letter'} has been shared with you. Tap to view or download it.`,
    createdAt: letter.employeeNotifiedAt ?? letter.createdAt,
    readAt: letter.employeeSeenAt ?? null
  }));
}

/** Called by the Offer letter page: every letter shared so far has now been seen. */
export function markOfferLettersSeen(session: Session) {
  if ((items ?? []).some(item => item.kind === 'offer-letter' && !item.readAt)) {
    items = items!.map(item => item.kind === 'offer-letter' ? { ...item, readAt: item.readAt ?? new Date().toISOString() } : item);
    emit();
  }
  return api('/employee/offer-letters/seen', { method: 'PATCH', body: JSON.stringify({}) }, session).catch(() => undefined);
}

/** Called by the Salary slips page: everything published so far has now been seen. */
export function markSalarySlipsSeen(session: Session) {
  const unseen = (items ?? []).filter(item => item.kind === 'payslip' && !item.readAt);
  if (unseen.length) {
    items = items!.map(item => item.kind === 'payslip' ? { ...item, readAt: item.readAt ?? new Date().toISOString() } : item);
    emit();
  }
  return api('/employee/payroll/seen', { method: 'PATCH', body: JSON.stringify({}) }, session).catch(() => undefined);
}

/** Called by the Announcements page when the employee opens one, so the bell count drops at once. */
export function markAnnouncementSeen(id: string) {
  if (!items?.some(item => item._id === id && !item.readAt)) return;
  items = items.map(item => item._id === id ? { ...item, readAt: new Date().toISOString() } : item);
  emit();
}

/** The announcement the bell asked the Announcements page to open, if any (read once). */
export function takeAnnouncementToOpen() {
  const id = sessionStorage.getItem(OPEN_KEY);
  sessionStorage.removeItem(OPEN_KEY);
  return id;
}
export const OPEN_ANNOUNCEMENT_EVENT = 'ae-open-announcement';

export function NotificationBell({ session }: { session: Session }) {
  const [, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  useScrollLock(open && isSheetLayout());
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => setVersion(value => value + 1);
    listeners.add(update);
    void refreshAnnouncements(session);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshAnnouncements(session, true); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshAnnouncements(session); };
    document.addEventListener('visibilitychange', onVisible);
    const onPush = () => void refreshAnnouncements(session, true);
    window.addEventListener(ANNOUNCEMENT_PUSH_EVENT, onPush);
    return () => { listeners.delete(update); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(ANNOUNCEMENT_PUSH_EVENT, onPush); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onClick); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const list = items ?? [];
  const unread = list.filter(item => !item.readAt).length;
  const recent = list.slice(0, 6);

  const openItem = (item: Item) => {
    setOpen(false);
    if (item.kind === 'payslip') {
      // The Salary slips page marks every slip as seen when it opens.
      if (location.hash.replace('#', '') === 'salary-slips') void markSalarySlipsSeen(session);
      else location.hash = 'salary-slips';
      return;
    }
    if (item.kind === 'offer-letter') {
      // The Offer letter page marks every letter as seen when it opens.
      if (location.hash.replace('#', '') === 'offer-letters') void markOfferLettersSeen(session);
      else location.hash = 'offer-letters';
      return;
    }
    sessionStorage.setItem(OPEN_KEY, item._id);
    if (location.hash.replace('#', '') === 'employee-announcements') window.dispatchEvent(new Event(OPEN_ANNOUNCEMENT_EVENT));
    else location.hash = 'employee-announcements';
  };
  const markAllRead = async () => {
    const pending = list.filter(item => !item.readAt && item.kind === 'announcement');
    pending.forEach(item => markAnnouncementSeen(item._id));
    await Promise.all([
      ...pending.map(item => api(`/employee/announcements/${item._id}/read`, { method: 'PATCH' }, session).catch(() => undefined)),
      markSalarySlipsSeen(session),
      markOfferLettersSeen(session)
    ]);
  };

  return <div className="bell" ref={root}>
    <button type="button" className={`icon-button bell-button${unread ? ' has-unread' : ''}`} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} aria-haspopup="dialog" onClick={() => { setOpen(value => !value); if (!open) void refreshAnnouncements(session); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 4.2 1.4 6 2.2 6.8a.5.5 0 0 1-.35.85H4.15a.5.5 0 0 1-.35-.85C4.6 16 6 14.2 6 10Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>
      {unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && <div className="bell-panel" role="dialog" aria-label="Notifications">
      <div className="bell-head">
        <strong>Notifications</strong>
        {unread > 0 && <button type="button" className="link-button" onClick={() => void markAllRead()}>Mark all as read</button>}
      </div>
      {items === null ? <p className="bell-empty">Loading…</p> : recent.length ? <ul className="bell-list">{recent.map(item => <li key={item._id}>
        <button type="button" className={`${item.readAt ? '' : 'unread'}${item.kind === 'payslip' ? ' bell-payslip' : ''}${item.kind === 'offer-letter' ? ' bell-offer-letter' : ''}`} onClick={() => openItem(item)}>
          <span className="bell-dot" aria-hidden="true" />
          <span className="bell-text">
            <strong>{item.title}</strong>
            <span>{item.body.length > 90 ? `${item.body.slice(0, 90)}…` : item.body}</span>
            <small>{formatDateTime(item.publishAt ?? item.createdAt)}</small>
          </span>
        </button>
      </li>)}</ul> : <p className="bell-empty">You're all caught up. New announcements, salary slips and offer letters will show here.</p>}
      <PushPrompt session={session} compact />
      <a className="bell-all" href="#employee-announcements" onClick={() => setOpen(false)}>View all announcements</a>
    </div>}
  </div>;
}
