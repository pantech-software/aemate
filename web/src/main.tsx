import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { api, getSession, prefetch, serverWake, sessionIdentity, subscribeToSession, updateSession, type Session } from './session';
import { ServerWakeNotice } from './ServerWakeNotice';
import { Shell, useCurrentPage } from './Shell';
import { isInsideMobileApp } from './download';
import { captureAnnouncementFromUrl } from './push';
import { initTheme } from './theme';
import { preventWheelOnNumberInputs } from './numberInputs';
// Start waking the API right away (it may have gone to sleep after a quiet period), so its start-up runs while
// the person types their password or the phone finds its location; again whenever the app comes back.
serverWake.wakeIfStale();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') serverWake.wakeIfStale(); });
window.addEventListener('online', () => serverWake.wakeIfStale());
window.addEventListener('pageshow', event => { if (event.persisted) serverWake.wakeIfStale(); });
initTheme();
preventWheelOnNumberInputs();
captureAnnouncementFromUrl();
import Login from './pages/Login';
import { businessDate, businessMonth } from './dates';

// Pages load as separate files: an employee's phone never downloads the admin pages, and the first screen
// appears sooner. Right after start-up the rest of the person's pages are fetched quietly (see warmUp).
const RELOADED_FOR_UPDATE = 'ae-reloaded-for-update';
function page<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>) {
  const component = lazy(() => load().then(module => { sessionStorage.removeItem(RELOADED_FOR_UPDATE); return module; }).catch(error => {
    // A new version was published while this tab was open and the old page files are gone: reload once.
    if (!sessionStorage.getItem(RELOADED_FOR_UPDATE)) { sessionStorage.setItem(RELOADED_FOR_UPDATE, '1'); window.location.reload(); return new Promise<never>(() => undefined); }
    throw error;
  }));
  return Object.assign(component, { preload: load });
}
const named = <M, K extends keyof M>(load: () => Promise<M>, name: K) => () => load().then(module => ({ default: module[name] as M[K] & React.ComponentType<any> }));
const holidayPages = () => import('./HolidayAnnouncementPages');
const offerLetterPages = () => import('./OfferLetterPages');
const ChangePasswordPage = page(() => import('./pages/ChangePassword'));
const EmployeeDashboard = page(() => import('./pages/EmployeeDashboard'));
const EmployeeHistory = page(() => import('./pages/EmployeeHistory'));
const AdminDashboard = page(() => import('./pages/AdminDashboard'));
const AdminEmployees = page(() => import('./pages/AdminEmployees'));
const AdminAttendance = page(() => import('./pages/AdminAttendance'));
const AdminLeave = page(() => import('./pages/AdminLeave'));
const AdminOffice = page(() => import('./pages/AdminOffice'));
const AdminReports = page(() => import('./pages/AdminReports'));
const EmployeeLeavePage = page(() => import('./EmployeeLeavePage'));
const EodReportsPage = page(() => import('./EodReportsPage'));
const PayrollPage = page(() => import('./PayrollPages'));
const AdminAnnouncementPage = page(named(holidayPages, 'AdminAnnouncementPage'));
const AdminHolidayPage = page(named(holidayPages, 'AdminHolidayPage'));
const EmployeeAnnouncementPage = page(named(holidayPages, 'EmployeeAnnouncementPage'));
const EmployeeHolidayPage = page(named(holidayPages, 'EmployeeHolidayPage'));
const AdminOfferLetterPage = page(named(offerLetterPages, 'AdminOfferLetterPage'));
const EmployeeOfferLetterPage = page(named(offerLetterPages, 'EmployeeOfferLetterPage'));
// The first screen's file starts downloading straight away, alongside this one.
const startedSignedIn = getSession();
if (startedSignedIn) void (startedSignedIn.role === 'EMPLOYEE' ? EmployeeDashboard : AdminDashboard).preload().catch(() => undefined);
const ADMIN_PAGES = [AdminDashboard, AdminAttendance, AdminLeave, AdminEmployees, AdminOfferLetterPage, EodReportsPage, PayrollPage, AdminHolidayPage, AdminReports, AdminOffice, ChangePasswordPage];
const EMPLOYEE_PAGES = [EmployeeDashboard, EmployeeHistory, EmployeeLeavePage, EodReportsPage, PayrollPage, EmployeeOfferLetterPage, EmployeeHolidayPage, ChangePasswordPage];

/**
 * Once the first screen is up and the browser is idle: fetch the person's other pages and the data they open
 * with, so moving around the app shows content at once (each page still refreshes it). Read-only requests.
 */
function warmUp(session: Session) {
  const run = () => {
    const employee = session.role === 'EMPLOYEE';
    for (const item of employee ? EMPLOYEE_PAGES : ADMIN_PAGES) void item.preload().catch(() => undefined);
    prefetch(employee
      ? ['/employee/leaves', `/employee/leaves/balance?month=${businessDate().slice(0, 7)}`, '/employee/leaves/balance', '/employee/eod-reports?page=1&limit=20', '/employee/holidays', '/employee/payroll', '/employee/offer-letters']
      : ['/admin/employees', '/admin/leaves?page=1&limit=20&status=PENDING', `/admin/leaves/balances?month=${businessMonth()}`, '/admin/eod-reports?page=1&limit=20', '/admin/holidays', '/admin/announcements'], session);
  };
  const idle = (window as any).requestIdleCallback as ((callback: () => void, options?: { timeout: number }) => number) | undefined;
  const timer = window.setTimeout(() => idle ? idle(run, { timeout: 3000 }) : run(), 1200);
  return () => window.clearTimeout(timer);
}

// Re-exported for pages that still import these from './main'.
export { api, Shell };
export type { Session };

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
// Captured as soon as the module loads: Chrome may fire it before React effects run.
let deferredInstallPrompt: InstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event as InstallPromptEvent;
    window.dispatchEvent(new Event('ae-install-prompt-available'));
  });
}
const INSTALL_SNOOZE_KEY = 'ae-install-snoozed-until';
const INSTALL_SNOOZE_MS = 24 * 60 * 60 * 1000; // ask again the next day after "Not now"

type Platform = 'ios' | 'android' | 'desktop';
const detectPlatform = (): Platform => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(ua) ? 'android' : 'desktop';
};
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true || isInsideMobileApp();
const INSTRUCTIONS: Record<Platform, string> = {
  ios: 'In Safari, tap the Share button, then “Add to Home Screen”.',
  android: 'Tap the ⋮ menu in Chrome, then “Install app” or “Add to Home screen”.',
  desktop: 'Click the install icon at the right end of the address bar, or open the browser menu and choose “Install AE Global Attendance”.'
};

function InstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(() => deferredInstallPrompt);
  const [visible, setVisible] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const platform = useState(detectPlatform)[0];
  useEffect(() => {
    if (isInstalled()) return;
    let snoozedUntil = 0;
    try { snoozedUntil = Number(localStorage.getItem(INSTALL_SNOOZE_KEY)) || 0; } catch { /* ignore */ }
    if (Date.now() < snoozedUntil) return;
    const sync = () => { if (deferredInstallPrompt) { setInstallEvent(deferredInstallPrompt); setVisible(true); } };
    const onInstalled = () => { deferredInstallPrompt = null; setInstallEvent(null); setVisible(false); };
    sync();
    // Show the banner even when the browser has not offered one-tap install (iPhone, or before Chrome is ready).
    const fallback = window.setTimeout(() => setVisible(true), 1500);
    window.addEventListener('ae-install-prompt-available', sync);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.clearTimeout(fallback); window.removeEventListener('ae-install-prompt-available', sync); window.removeEventListener('appinstalled', onInstalled); };
  }, []);
  useEffect(() => { document.body.classList.toggle('has-install-prompt', visible); return () => document.body.classList.remove('has-install-prompt'); }, [visible]);
  if (!visible) return null;
  const snooze = () => { setVisible(false); try { localStorage.setItem(INSTALL_SNOOZE_KEY, String(Date.now() + INSTALL_SNOOZE_MS)); } catch { /* ignore */ } };
  const install = async () => {
    if (!installEvent) { setShowSteps(true); return; }
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    deferredInstallPrompt = null;
    setInstallEvent(null);
    if (choice.outcome === 'accepted') setVisible(false); else setShowSteps(true);
  };
  return <div className="install-prompt" role="dialog" aria-label="Install AE Global Attendance">
    <img src="/icon.svg" alt="" width={40} height={40} />
    <div>
      <strong>Install AE Global Attendance</strong>
      <span>{showSteps ? INSTRUCTIONS[platform] : 'Open it from your home screen like an app — faster punching, no browser bars.'}</span>
    </div>
    {!showSteps && <button className="primary small" onClick={() => void install()}>{installEvent ? 'Install' : 'How to install'}</button>}
    <button className="install-close" aria-label="Not now" onClick={snooze}>×</button>
  </div>;
}

function NotFound({ session }: { session: Session }) {
  return <Shell title="Not found" session={session}><div className="card"><h2>Page not found</h2><p className="muted">This page does not exist or you do not have access to it.</p><a className="link" href="#dashboard">Go to dashboard →</a></div></Shell>;
}

function AdminWorkspace({ session }: { session: Session }) {
  const page = useCurrentPage();
  const legacy = { session, onLogout: () => undefined, onNavigate: (next: string) => { window.location.hash = next; }, api, Shell };
  switch (page) {
    case 'dashboard': return <AdminDashboard session={session} />;
    case 'attendance': return <AdminAttendance session={session} />;
    case 'employees': return <AdminEmployees session={session} />;
    case 'offer-letters': return <AdminOfferLetterPage session={session} />;
    case 'leaves': return <AdminLeave session={session} />;
    case 'eod-reports': return <EodReportsPage {...legacy} />;
    case 'payroll': return <PayrollPage {...legacy} />;
    case 'holidays': return <AdminHolidayPage {...legacy} />;
    case 'announcements': return <AdminAnnouncementPage {...legacy} />;
    case 'reports': return <AdminReports session={session} />;
    case 'office': return <AdminOffice session={session} />;
    case 'change-password': return <ChangePasswordPage session={session} />;
    default: return <NotFound session={session} />;
  }
}

function EmployeeWorkspace({ session }: { session: Session }) {
  const page = useCurrentPage();
  const legacy = { session, onLogout: () => undefined, onNavigate: (next: string) => { window.location.hash = next; }, api, Shell };
  switch (page) {
    case 'dashboard': return <EmployeeDashboard session={session} />;
    case 'employee-history': return <EmployeeHistory session={session} />;
    case 'eod-reports': return <EodReportsPage {...legacy} employee />;
    case 'employee-leaves': return <EmployeeLeavePage session={session} />;
    case 'salary-slips': return <PayrollPage {...legacy} employee />;
    case 'offer-letters': return <EmployeeOfferLetterPage session={session} />;
    case 'employee-holidays': return <EmployeeHolidayPage {...legacy} />;
    case 'employee-announcements': return <EmployeeAnnouncementPage {...legacy} />;
    case 'change-password': return <ChangePasswordPage session={session} />;
    default: return <NotFound session={session} />;
  }
}

class AppErrorBoundary extends React.Component<React.PropsWithChildren, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('[WEB_RENDER_ERROR]', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="auth"><div className="card auth-card"><h1>Something went wrong</h1><p className="muted">The page could not be displayed. Reloading usually fixes this.</p><button className="primary block" onClick={() => window.location.reload()}>Reload</button></div></div>;
  }
}

function App() {
  const [session, setSession] = useState<Session | null>(() => getSession());
  // Follows sign-in, refresh and sign-out in this tab and in other tabs.
  useEffect(() => subscribeToSession(setSession), []);
  // Refresh the display name after a reload.
  useEffect(() => {
    if (!session) return;
    void api('/auth/session', {}, session).then(result => {
      const current = getSession();
      if (current && (current.mustChangePassword || (result.name && current.name !== result.name))) updateSession({ mustChangePassword: false, name: result.name ?? current.name });
    }).catch(() => undefined);
  }, [sessionIdentity(session)]);
  useEffect(() => session ? warmUp(session) : undefined, [sessionIdentity(session)]);
  let content: React.ReactNode;
  if (!session) content = <Login />;
  else content = session.role === 'EMPLOYEE' ? <EmployeeWorkspace key={sessionIdentity(session)} session={session} /> : <AdminWorkspace key={sessionIdentity(session)} session={session} />;
  return <><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading" />}>{content}</Suspense><ServerWakeNotice popup={!!session} /><InstallPrompt /></>;
}

if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js'); });
createRoot(document.getElementById('root')!).render(<React.StrictMode><AppErrorBoundary><App /></AppErrorBoundary></React.StrictMode>);
