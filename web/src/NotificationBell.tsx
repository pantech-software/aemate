import { useEffect, useRef, useState } from 'react';
import { api, type Session } from './session';
import { formatDateTime } from './dates';
import { PushPrompt } from './PushPrompt';
import { isSheetLayout, useScrollLock } from './scrollLock';
import { ANNOUNCEMENT_PUSH_EVENT } from './push';

// One shared list of the employee's announcements, so every page's top bar shows the same unread count
// without fetching again on each navigation.
type Item = { _id: string; title: string; body: string; publishAt?: string; createdAt?: string; readAt?: string | null };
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
  inFlight = api('/employee/announcements', {}, session)
    .then((list: Item[]) => { items = list ?? []; loadedAt = Date.now(); emit(); })
    .catch(() => undefined)
    .finally(() => { inFlight = null; });
  return inFlight;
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
    sessionStorage.setItem(OPEN_KEY, item._id);
    if (location.hash.replace('#', '') === 'employee-announcements') window.dispatchEvent(new Event(OPEN_ANNOUNCEMENT_EVENT));
    else location.hash = 'employee-announcements';
  };
  const markAllRead = async () => {
    const pending = list.filter(item => !item.readAt);
    pending.forEach(item => markAnnouncementSeen(item._id));
    await Promise.all(pending.map(item => api(`/employee/announcements/${item._id}/read`, { method: 'PATCH' }, session).catch(() => undefined)));
  };

  return <div className="bell" ref={root}>
    <button type="button" className={`icon-button bell-button${unread ? ' has-unread' : ''}`} aria-label={unread ? `Announcements, ${unread} unread` : 'Announcements'} aria-expanded={open} aria-haspopup="dialog" onClick={() => { setOpen(value => !value); if (!open) void refreshAnnouncements(session); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 4.2 1.4 6 2.2 6.8a.5.5 0 0 1-.35.85H4.15a.5.5 0 0 1-.35-.85C4.6 16 6 14.2 6 10Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>
      {unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && <div className="bell-panel" role="dialog" aria-label="Announcements">
      <div className="bell-head">
        <strong>Notifications</strong>
        {unread > 0 && <button type="button" className="link-button" onClick={() => void markAllRead()}>Mark all as read</button>}
      </div>
      {items === null ? <p className="bell-empty">Loading…</p> : recent.length ? <ul className="bell-list">{recent.map(item => <li key={item._id}>
        <button type="button" className={item.readAt ? '' : 'unread'} onClick={() => openItem(item)}>
          <span className="bell-dot" aria-hidden="true" />
          <span className="bell-text">
            <strong>{item.title}</strong>
            <span>{item.body.length > 90 ? `${item.body.slice(0, 90)}…` : item.body}</span>
            <small>{formatDateTime(item.publishAt ?? item.createdAt)}</small>
          </span>
        </button>
      </li>)}</ul> : <p className="bell-empty">You're all caught up. New announcements will show here.</p>}
      <PushPrompt session={session} compact />
      <a className="bell-all" href="#employee-announcements" onClick={() => setOpen(false)}>View all announcements</a>
    </div>}
  </div>;
}
