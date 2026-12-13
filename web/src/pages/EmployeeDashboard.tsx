import { useEffect, useRef, useState } from 'react';
import { api, ApiError, readCached, serverWake, type Session } from '../session';
import { classifyPunchFailure, CONFIRM_PUNCH_OUT_WITHIN_MS, punchField, punchStatusNote, type PunchType } from '../punchOutcome';
import { createPollGate } from '../polling';
import { businessDate, formatDate, formatDuration, formatTime, greeting } from '../dates';
import { getBestLocation, gpsStatus, hasNativeLocation, isDesktop, nativeLocation, readyFix, startGpsWarmup, subscribeGps, type GpsStatus, type Point } from '../geo';
import { confirmDialog, Notice, Shell } from '../Shell';
import { StatusTag } from '../attendanceStatus';
import { useServerStarting } from '../ServerWakeNotice';

type LocationResult = { officeName?: string; distanceMeters: number; allowedRadiusMeters: number; accuracyMeters: number; inside: boolean };
type Phase = 'idle' | 'locating' | 'submitting';
type Message = { kind: 'success' | 'error' | 'info' | 'warning'; text: string } | null;
const punchVerb = (type: PunchType) => type === 'PUNCH_IN' ? 'punch in' : 'punch out';

const REFRESH_EVERY_MS = 60_000;
const monthPath = (month: string) => `/employee/attendance/month?month=${month}`;
const previousMonthOf = (month: string) => { const date = new Date(`${month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() - 1); return date.toISOString().slice(0, 7); };
const workRows = (result: any) => (result?.rows ?? []).filter((row: any) => row.status !== 'WEEKLY_OFF');
// Last 7 days with the same status rules as Attendance history (late, half day, absent after 12:00), not the status saved at punch time.
const lastSevenDays = (current: any, previous: any) => {
  const rows = workRows(current).concat(workRows(previous));
  return rows.filter((row: any, index: number) => rows.findIndex((other: any) => other.date === row.date) === index).slice(0, 7);
};
/** What the page showed last time (this session), so it opens at once and then refreshes. */
const cachedHome = () => {
  const month = businessDate().slice(0, 7);
  const me = readCached('/employee/me'), today = readCached('/employee/attendance/today'), current = readCached(monthPath(month));
  if (me === undefined || today === undefined || current === undefined) return null;
  return { me, today, recent: lastSevenDays(current, readCached(monthPath(previousMonthOf(month)))) };
};

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), intervalMs); return () => window.clearInterval(timer); }, [intervalMs]);
  return now;
}

export default function EmployeeDashboard({ session }: { session: Session }) {
  const [cached] = useState(cachedHome);
  const [profile, setProfile] = useState<any>(cached?.me);
  const [today, setToday] = useState<any>(cached?.today ?? null);
  const [recent, setRecent] = useState<any[]>(cached?.recent ?? []);
  const loadRecentDays = async () => {
    const month = businessDate().slice(0, 7);
    const previousMonth = previousMonthOf(month);
    // In the first days of a month the last 7 days reach into the previous one: ask for both at once.
    const early = Number(businessDate().slice(8, 10)) < 10;
    const [current, previous] = await Promise.all([api(monthPath(month), {}, session), early ? api(monthPath(previousMonth), {}, session).catch(() => null) : null]);
    if (!early && workRows(current).length < 7) return lastSevenDays(current, await api(monthPath(previousMonth), {}, session).catch(() => null));
    return lastSevenDays(current, previous);
  };
  const [loaded, setLoaded] = useState(!!cached);
  const [phase, setPhase] = useState<Phase>('idle');
  const serverStarting = useServerStarting();
  const [message, setMessage] = useState<Message>(null);
  const [location, setLocation] = useState<LocationResult | null>(null);
  const now = useNow(30_000);
  const [gps, setGps] = useState<GpsStatus>(() => gpsStatus());
  const busyRef = useRef(false);
  busyRef.current = phase !== 'idle';
  // Right after a punch the button turns from "Punch in" into "Punch out". A second tap in a hurry must not punch
  // straight out again, so the button ignores taps for a moment after every change.
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<number>();
  const settle = () => { setSettling(true); window.clearTimeout(settleTimer.current); settleTimer.current = window.setTimeout(() => setSettling(false), 2500); };
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  // Every load, and every punch result, takes a number; a load only shows its answer if nothing newer has been
  // shown since. Otherwise a refresh that was already on its way when the person punched (likely when the
  // server was waking up and everything answers at once) could put "Not punched in" back over a saved punch.
  const version = useRef(0);

  const load = async () => {
    const mine = ++version.current;
    const [me, current, history] = await Promise.all([api('/employee/me', {}, session), api('/employee/attendance/today', {}, session), loadRecentDays()]);
    if (mine !== version.current) return;
    setProfile(me); setToday(current); setRecent(history); setLoaded(true);
  };
  /** Shows a punch the server confirmed, ahead of any older refresh still on its way, then refreshes the rest. */
  const showSaved = (record: any) => {
    version.current++;
    settle();
    setToday(record);
    setLoaded(true);
    void load().catch(() => undefined);
  };

  useEffect(() => {
    let active = true;
    // Attendance status only — no GPS polling (it drains the battery and is not needed until a punch).
    const gate = createPollGate(async () => { try { await load(); } catch (error) { if (active) setMessage({ kind: 'error', text: (error as Error).message }); } }, { minIntervalMs: 10_000, isBlocked: () => busyRef.current });
    void gate.trigger({ force: true });
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void gate.trigger(); }, REFRESH_EVERY_MS);
    const onReturn = () => { if (document.visibilityState === 'visible') void gate.trigger(); };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => { active = false; window.clearInterval(interval); document.removeEventListener('visibilitychange', onReturn); window.removeEventListener('focus', onReturn); };
  }, []);

  // A new day while the page is open: load today's (empty) record.
  const dayKey = businessDate(now);
  useEffect(() => { if (today?.date && today.date !== dayKey) void load().catch(() => undefined); }, [dayKey]);
  const dayDone = Boolean(today?.punchOut) && today?.date === dayKey;
  // Keep a GPS fix warm while the screen is visible and a punch is still possible,
  // so tapping Punch is instant instead of waiting for a cold GPS start.
  useEffect(() => {
    if (!loaded || dayDone) return;
    let stop: (() => void) | null = null;
    const sync = () => {
      if (document.visibilityState === 'visible' && !stop) stop = startGpsWarmup();
      else if (document.visibilityState !== 'visible' && stop) { stop(); stop = null; }
    };
    sync();
    const unsubscribe = subscribeGps(() => setGps(gpsStatus()));
    const refreshStatus = window.setInterval(() => setGps(gpsStatus()), 5_000);
    document.addEventListener('visibilitychange', sync);
    return () => { document.removeEventListener('visibilitychange', sync); window.clearInterval(refreshStatus); unsubscribe(); stop?.(); };
  }, [loaded, dayDone]);

  const locate = async (fresh = false): Promise<{ point: Point; kept: boolean }> => {
    // In the phone app, the app reads the position itself, so the server can refuse a fake GPS app's position.
    if (hasNativeLocation()) {
      setPhase('locating');
      const native = await nativeLocation();
      if (native) return { point: native, kept: false };
    }
    const ready = fresh ? null : readyFix();
    if (ready) return { point: ready, kept: true };
    setPhase('locating');
    setMessage({ kind: 'info', text: fresh ? 'Checking your location again… keep this screen open.' : 'Getting your location… keep this screen open.' });
    return { point: await getBestLocation({ useReadyFix: !fresh }), kept: false };
  };

  const checkLocation = async () => {
    if (busyRef.current) return;
    try {
      const { point } = await locate();
      const result = await api('/employee/location/check', { method: 'POST', body: JSON.stringify({ ...point, device: isDesktop() ? 'desktop' : 'mobile' }) }, session);
      const inside = Boolean(result.locationVerified);
      setLocation({ officeName: result.officeName, distanceMeters: Math.round(result.distanceMeters ?? result.distanceFromOffice ?? 0), allowedRadiusMeters: result.allowedRadiusMeters, accuracyMeters: Math.round(result.accuracy ?? point.accuracy), inside });
      setMessage(inside ? { kind: 'success', text: 'You are inside the office area. You can punch now.' } : { kind: 'warning', text: result.accuracyVerified === false ? 'Your GPS signal is weak. Move near a window and check again.' : 'You are outside the office area.' });
    } catch (error) { setMessage({ kind: 'error', text: (error as Error).message }); } finally { setPhase('idle'); }
  };

  const send = (type: PunchType, point: Point) => {
    setPhase('submitting');
    setMessage({ kind: 'info', text: type === 'PUNCH_IN' ? 'Recording your punch in…' : 'Recording your punch out…' });
    return api(type === 'PUNCH_IN' ? '/attendance/punch-in' : '/attendance/punch-out', { method: 'POST', body: JSON.stringify({ ...point, device: isDesktop() ? 'desktop' : 'mobile' }) }, session);
  };

  /**
   * After the answer to a punch was lost (connection dropped, app sent to the background, server restarting),
   * the punch may or may not have been saved. Ask the server what it has instead of guessing or sending it
   * again. Returns today's record, or undefined when the server cannot be reached to check.
   */
  const savedRecord = async (): Promise<any | undefined> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await serverWake.wake(); return await api('/employee/attendance/today', {}, session); }
      catch { /* try once more */ }
    }
    return undefined;
  };

  const punch = async (type: PunchType) => {
    if (busyRef.current || settling) return;
    const field = punchField(type);
    // Punching out soon after punching in is usually a mistake (or a second tap): ask first.
    const since = currentDay?.punchIn?.timestamp ? Date.now() - new Date(currentDay.punchIn.timestamp).getTime() : Infinity;
    if (type === 'PUNCH_OUT' && since < CONFIRM_PUNCH_OUT_WITHIN_MS) {
      busyRef.current = true;
      const sure = await confirmDialog({ title: 'Punch out now?', message: `You punched in at ${formatTime(currentDay.punchIn.timestamp)}, ${formatDuration(since / 60_000)} ago. Punching out ends your working day.`, confirmLabel: 'Punch out', cancelLabel: 'Keep working' });
      busyRef.current = false;
      if (!sure) return;
    }
    let sent = false;
    try {
      let { point, kept } = await locate();
      let result: any;
      try {
        sent = true;
        result = await send(type, point);
      } catch (error) {
        // A position kept from a few seconds ago may be from before the person walked in. The server did not save
        // anything, so take a fresh reading and try once more.
        if (classifyPunchFailure(error, type, { sent, usedKeptPosition: kept }) !== 'retry-fresh-location') throw error;
        sent = false;
        ({ point } = await locate(true));
        sent = true;
        result = await send(type, point);
      }
      if (result.location) setLocation({ ...result.location, inside: true });
      showSaved(result);
      const note = type === 'PUNCH_IN' ? punchStatusNote(result.status) : '';
      setMessage({ kind: note && result.status === 'ABSENT' ? 'warning' : 'success', text: `${type === 'PUNCH_IN' ? 'Punched in' : 'Punched out'} at ${formatTime(result[field]?.timestamp)}. Recorded.${note ? ` ${note}` : ''}` });
    } catch (error) {
      if (error instanceof ApiError && error.body?.location) setLocation({ ...error.body.location, inside: false });
      const outcome = classifyPunchFailure(error, type, { sent, usedKeptPosition: false });
      // Already saved (a double tap, another device, or a retry after a lost answer): show it as done.
      if (error instanceof ApiError && outcome === 'already-saved') {
        showSaved(error.body.attendance);
        setMessage({ kind: 'success', text: `Your ${punchVerb(type)} is already recorded at ${formatTime(error.body.attendance[field].timestamp)}.` });
        return;
      }
      // Other refusals that carry the current record (a punch-out straight after the punch-in): show that record
      // and the reason.
      if (error instanceof ApiError && error.status === 409 && error.body?.attendance) { showSaved(error.body.attendance); setMessage({ kind: 'warning', text: error.message }); return; }
      if (error instanceof ApiError && error.status === 409) void load().catch(() => undefined);
      // The punch went out but no clear answer came back: find out whether it was saved.
      if (outcome === 'check-server') {
        setMessage({ kind: 'info', text: `Checking whether your ${punchVerb(type)} was recorded…` });
        const record = await savedRecord();
        if (record?.[field]) {
          showSaved(record);
          setMessage({ kind: 'success', text: `Your ${punchVerb(type)} was recorded at ${formatTime(record[field].timestamp)}.` });
          return;
        }
        if (record !== undefined) {
          showSaved(record);
          setMessage({ kind: 'error', text: `Your ${punchVerb(type)} was not recorded (the connection dropped). Please tap ${type === 'PUNCH_IN' ? 'Punch in' : 'Punch out'} again.` });
          return;
        }
        setMessage({ kind: 'error', text: `We could not confirm your ${punchVerb(type)} because the server cannot be reached. Check your connection; this page will show it once it is recorded.` });
        return;
      }
      setMessage({ kind: 'error', text: (error as Error).message });
    } finally { setPhase('idle'); }
  };

  // Yesterday's record (the app left open overnight) is not today's: never offer "Punch out" against it.
  const currentDay = today && today.date && today.date !== businessDate(now) ? null : today;
  const punchedIn = Boolean(currentDay?.punchIn);
  const punchedOut = Boolean(currentDay?.punchOut);
  const workedMinutes = punchedOut ? currentDay?.totalWorkingMinutes : punchedIn ? (now.getTime() - new Date(currentDay.punchIn.timestamp).getTime()) / 60000 : 0;
  const status = punchedOut ? { label: 'Day complete', tone: 'done' } : punchedIn ? { label: 'Working', tone: 'working' } : { label: 'Not punched in', tone: 'idle' };
  const name = profile?.name || session.name || session.employeeId || 'there';
  const busyLabel = phase === 'locating' ? 'Getting location…' : phase === 'submitting' ? (serverStarting ? 'Starting the server…' : 'Saving…') : null;

  return <Shell title="Today" session={session}>
    <section className="hero">
      <div>
        <p className="eyebrow">{formatDate(businessDate(now))}</p>
        <h1>{greeting(now)}, {String(name).split(' ')[0]}</h1>
        <p className="muted">{profile?.employeeId || session.employeeId}{profile?.designation ? ` · ${profile.designation}` : ''}</p>
      </div>
    </section>

    <div className={`card punch-card tone-${status.tone}`}>
      <div className="punch-status">
        <span className={`status-dot ${status.tone}`} aria-hidden="true" />
        <div><strong>{loaded ? status.label : 'Loading…'}</strong><span className="muted">{punchedOut ? `Worked ${formatDuration(workedMinutes)}` : punchedIn ? `Since ${formatTime(currentDay.punchIn.timestamp)} · ${formatDuration(workedMinutes)} so far` : 'Punch in when you reach the office.'}</span></div>
      </div>
      <div className="punch-times">
        <div><span>Punch in</span><strong>{formatTime(currentDay?.punchIn?.timestamp)}</strong></div>
        <div><span>Punch out</span><strong>{formatTime(currentDay?.punchOut?.timestamp)}</strong></div>
        <div><span>Working time</span><strong>{punchedIn ? formatDuration(workedMinutes) : '--'}</strong></div>
      </div>
      {!punchedOut && <button className="primary punch-button" disabled={!loaded || phase !== 'idle' || settling} onClick={() => void punch(punchedIn ? 'PUNCH_OUT' : 'PUNCH_IN')}>
        {busyLabel ?? (punchedIn ? 'Punch out' : 'Punch in')}
      </button>}
      {message && <Notice kind={message.kind} onClose={phase === 'idle' ? () => setMessage(null) : undefined}>{message.text}</Notice>}
      {!punchedOut && <p className={`gps-status gps-${gps.state}`}><span aria-hidden="true" />{gps.state === 'ready' ? `Location ready · ±${gps.accuracy} m` : gps.state === 'approximate' ? `Approximate location only · ±${gps.accuracy} m${gps.accuracy! >= 1000 ? ' (laptop location)' : ''}` : gps.state === 'denied' ? 'Location is blocked — allow location access in your settings' : gps.state === 'unsupported' ? 'Location is not available in this browser' : 'Finding your location…'}</p>}
      <p className="hint">Attendance is only accepted inside the office area.</p>
    </div>

    <div className="card">
      <div className="card-head"><h2>Office location</h2><button className="small" onClick={() => void checkLocation()} disabled={phase !== 'idle'}>{phase === 'locating' ? 'Checking…' : 'Check my location'}</button></div>
      {location ? <div className="metric-grid">
        <div><span>Status</span><strong className={location.inside ? 'good' : 'bad'}>{location.inside ? 'Inside office' : 'Outside office'}</strong></div>
        <div><span>Distance</span><strong>{location.distanceMeters} m</strong></div>
        <div><span>Allowed</span><strong>{location.allowedRadiusMeters} m</strong></div>
        <div><span>GPS accuracy</span><strong>±{location.accuracyMeters} m</strong></div>
      </div> : <p className="muted">Not checked yet. Use “Check my location” if you are unsure whether you are inside the office area.</p>}
    </div>

    <div className="card">
      <div className="card-head"><h2>Last 7 days</h2><a className="link" href="#employee-history">Full history →</a></div>
      {recent.length ? <ul className="day-list">{recent.map(record => <li key={record.date}>
        <div><strong>{formatDate(record.date)}</strong><span className="muted">{formatTime(record.punchIn?.timestamp)} – {formatTime(record.punchOut?.timestamp)}</span></div>
        <div className="day-list-right"><StatusTag row={record} today={businessDate(now)} /><span className="muted">{record.totalWorkingMinutes ? formatDuration(record.totalWorkingMinutes) : ''}</span></div>
      </li>)}</ul> : <p className="muted">{loaded ? 'No attendance recorded yet.' : 'Loading…'}</p>}
    </div>
  </Shell>;
}
