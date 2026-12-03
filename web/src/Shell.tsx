import React, { useEffect, useState } from 'react';
import { clearSession, type Session } from './session';
import { Logo } from './Logo';
import { NotificationBell } from './NotificationBell';
import { forgetPushDevice, syncPush } from './push';

// Once per signed-in employee per page load: keep this device registered for notifications (asks nothing).
let pushSyncedFor = '';

export type NavItem = { page: string; label: string; superAdminOnly?: boolean };

// Hash routes. Employee route names keep their previous values so bookmarks keep working.
export const ADMIN_NAV: NavItem[] = [
  { page: 'dashboard', label: 'Dashboard' },
  { page: 'attendance', label: 'Attendance' },
  { page: 'employees', label: 'Employees' },
  { page: 'leaves', label: 'Leave' },
  { page: 'eod-reports', label: 'EOD reports' },
  { page: 'payroll', label: 'Payroll' },
  { page: 'holidays', label: 'Holidays' },
  { page: 'announcements', label: 'Announcements' },
  { page: 'reports', label: 'Yearly report' },
  { page: 'office', label: 'Office location' },
  { page: 'change-password', label: 'Change password' }
];
export const EMPLOYEE_NAV: NavItem[] = [
  { page: 'dashboard', label: 'Today' },
  { page: 'employee-history', label: 'My attendance' },
  { page: 'eod-reports', label: 'EOD reports' },
  { page: 'employee-leaves', label: 'My leave' },
  { page: 'salary-slips', label: 'Salary slips' },
  { page: 'employee-holidays', label: 'Holidays' },
  { page: 'employee-announcements', label: 'Announcements' },
  { page: 'change-password', label: 'Change password' }
];
export const navFor = (session: Session) => session.role === 'EMPLOYEE' ? EMPLOYEE_NAV : ADMIN_NAV.filter(item => !item.superAdminOnly || session.role === 'SUPER_ADMIN');

export const currentPage = () => decodeURIComponent(window.location.hash.replace(/^#/, '')) || 'dashboard';
export function navigate(page: string) { if (currentPage() !== page) window.location.hash = page; }
export function useCurrentPage() {
  const [page, setPage] = useState(currentPage);
  useEffect(() => {
    const onChange = () => { setPage(currentPage()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return page;
}

const roleLabel = (session: Session) => session.role === 'SUPER_ADMIN' ? 'Super admin' : session.role === 'ADMIN' ? 'Admin' : 'Employee';

// Extra props (onLogout, onNavigate) are accepted for compatibility with pages
// that still pass them; navigation is hash based and sign-out clears the session.
export function Shell({ title, session, children }: { title: string; session: Session; children: React.ReactNode; onLogout?: () => void; onNavigate?: (page: any) => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const page = useCurrentPage();
  const items = navFor(session);
  useEffect(() => { document.title = `${title} · AE Global Attendance`; }, [title]);
  useEffect(() => { setMenuOpen(false); }, [page]);
  // While the mobile menu is open, the page behind it must not scroll (iOS ignores overflow:hidden alone,
  // so the body is pinned at its scroll position and restored on close). Escape and widening to desktop close it.
  useEffect(() => {
    if (!menuOpen) return;
    const scrollY = window.scrollY;
    const hashAtOpen = location.hash;
    const body = document.body;
    body.style.top = `-${scrollY}px`;
    body.classList.add('menu-locked');
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    const desktop = window.matchMedia('(min-width: 801px)');
    const onWide = () => { if (desktop.matches) setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    desktop.addEventListener('change', onWide);
    return () => {
      body.classList.remove('menu-locked');
      body.style.top = '';
      // Same page: back where the user was. A menu link to another page starts at the top.
      window.scrollTo(0, location.hash === hashAtOpen ? scrollY : 0);
      window.removeEventListener('keydown', onKey);
      desktop.removeEventListener('change', onWide);
    };
  }, [menuOpen]);
  const signOut = async () => { if (await confirmDialog({ title: 'Sign out?', message: 'You will need to sign in again to use AE Global Attendance on this device.', confirmLabel: 'Sign out' })) { await forgetPushDevice(session); clearSession(); } };
  useEffect(() => {
    const id = `${session.role}:${session.employeeId ?? session.loginId}`;
    if (session.role !== 'EMPLOYEE' || pushSyncedFor === id) return;
    pushSyncedFor = id;
    void syncPush(session);
  }, [session.employeeId]);
  const who = session.name || session.employeeId || session.loginId || roleLabel(session);
  return <div className="app">
    <header className="topbar">
      <button className="icon-button menu-toggle" aria-label="Open menu" aria-expanded={menuOpen} aria-controls="primary-navigation" onClick={() => setMenuOpen(open => !open)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
      </button>
      <a className="brand" href="#dashboard" aria-label="AE Global Attendance, home"><Logo size={30} /></a>
      <div className="topbar-user">
        <span className="topbar-name">{who}<small>{roleLabel(session)}</small></span>
        {session.role === 'EMPLOYEE' && <NotificationBell session={session} />}
        <button className="ghost small" onClick={signOut}>Sign out</button>
      </div>
    </header>
    {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} />}
    <nav id="primary-navigation" className={menuOpen ? 'sidebar open' : 'sidebar'} aria-label="Main">
      {items.map(item => <a key={item.page} href={`#${item.page}`} className={page === item.page ? 'active' : ''} aria-current={page === item.page ? 'page' : undefined}>{item.label}</a>)}
      <button className="ghost sidebar-signout" onClick={signOut}>Sign out</button>
    </nav>
    <main className="content">{children}</main>
    <ConfirmHost />
  </div>;
}

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return <section className="hero">
    <div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
    {actions && <div className="hero-actions">{actions}</div>}
  </section>;
}

export function Notice({ kind = 'info', children, onClose }: { kind?: 'info' | 'success' | 'error' | 'warning'; children: React.ReactNode; onClose?: () => void }) {
  if (!children) return null;
  return <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
    <span>{children}</span>
    {onClose && <button className="notice-close" aria-label="Dismiss" onClick={onClose}>×</button>}
  </div>;
}

export function Modal({ title, eyebrow, onClose, children, wide }: { title: string; eyebrow?: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onClick={onClose}>
    <div className={`card modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
      <div className="modal-head"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2>{title}</h2></div><button className="icon-button" aria-label="Close" onClick={onClose}>×</button></div>
      {children}
    </div>
  </div>;
}

export function PasswordInput({ value, onChange, autoComplete = 'current-password', minLength, id, required = true }: { value: string; onChange: (value: string) => void; autoComplete?: string; minLength?: number; id?: string; required?: boolean }) {
  const [visible, setVisible] = useState(false);
  return <span className="password-input">
    <input id={id} type={visible ? 'text' : 'password'} value={value} onChange={event => onChange(event.target.value)} autoComplete={autoComplete} minLength={minLength} required={required} />
    <button type="button" className="password-toggle" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(current => !current)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.75" />{visible && <path d="M4 4l16 16" />}</svg>
    </button>
  </span>;
}

type ConfirmOptions = { title: string; message?: React.ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type ConfirmRequest = ConfirmOptions & { resolve: (confirmed: boolean) => void };
let showConfirm: ((request: ConfirmRequest) => void) | null = null;

/** Ask the user to confirm an action in an in-app dialog. Resolves true when they confirm. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise(resolve => {
    if (showConfirm) showConfirm({ ...options, resolve });
    else resolve(window.confirm([options.title, typeof options.message === 'string' ? options.message : ''].filter(Boolean).join('\n\n')));
  });
}

export function ConfirmHost() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    showConfirm = next => setRequest(current => { current?.resolve(false); return next; });
    return () => { showConfirm = null; };
  }, []);
  useEffect(() => {
    if (!request) return;
    // Capture phase: Escape closes only this dialog, not a modal underneath it.
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [request]);
  if (!request) return null;
  function close(confirmed: boolean) { request?.resolve(confirmed); setRequest(null); }
  return <div className="modal-backdrop confirm-backdrop" onClick={() => close(false)}>
    <div className={`card confirm-dialog${request.danger ? ' confirm-danger' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={request.message ? 'confirm-message' : undefined} onClick={event => event.stopPropagation()}>
      <span className="confirm-icon" aria-hidden="true">{request.danger ? '!' : '?'}</span>
      <h2 id="confirm-title">{request.title}</h2>
      {request.message && <p id="confirm-message" className="muted">{request.message}</p>}
      <div className="confirm-actions">
        <button type="button" onClick={() => close(false)} autoFocus>{request.cancelLabel ?? 'Cancel'}</button>
        <button type="button" className={request.danger ? 'danger-solid' : 'primary'} onClick={() => close(true)}>{request.confirmLabel ?? 'Confirm'}</button>
      </div>
    </div>
  </div>;
}

export const Empty = ({ children }: { children: React.ReactNode }) => <p className="empty">{children}</p>;
