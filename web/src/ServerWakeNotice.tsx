import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { LAST_COLD_START_KEY, serverWake } from './session';
import { startupCountdown, startupEstimateMs } from './serverWake';
import { useScrollLock } from './scrollLock';

/** Shown only when waking takes this long: a warm server answers well before, and nothing flashes. */
const SHOW_AFTER_MS = 1500;

/** The server's wake state, for labels such as "Starting the server…" on a busy button. */
export function useServerWake() {
  return useSyncExternalStore(serverWake.subscribe, serverWake.getSnapshot);
}

/** True while the server has been starting for longer than a moment. */
export function useServerStarting() {
  const { state, since } = useServerWake();
  const [, tick] = useState(0);
  const elapsed = Date.now() - since;
  useEffect(() => {
    if (state !== 'waking' || elapsed >= SHOW_AFTER_MS) return;
    const timer = window.setTimeout(() => tick(value => value + 1), SHOW_AFTER_MS - elapsed);
    return () => window.clearTimeout(timer);
  }, [state, since]);
  return state === 'waking' && elapsed >= SHOW_AFTER_MS;
}

function lastColdStartMs() {
  try { return Number(localStorage.getItem(LAST_COLD_START_KEY)) || null; } catch { return null; }
}

/** The countdown for the start-up under way, refreshed every second while it is shown. */
function useCountdown(active: boolean, since: number) {
  const [estimate, setEstimate] = useState(() => startupEstimateMs(lastColdStartMs()));
  const [, tick] = useState(0);
  // A new start-up: read the latest measured duration (the previous wake may have just stored it).
  useEffect(() => { setEstimate(startupEstimateMs(lastColdStartMs())); }, [since]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return startupCountdown(Date.now() - since, estimate);
}

function ProgressBar({ progress, overdue }: { progress: number; overdue: boolean }) {
  return <div className={`server-wake-bar${overdue ? ' overdue' : ''}`} role="progressbar" aria-label="Starting the server" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
    <i style={{ width: `${Math.round(progress * 100)}%` }} />
  </div>;
}

/**
 * Shown while the server starts after a quiet period (and when it cannot be reached), with a countdown to when
 * it should be ready and a progress bar, so it is clear the app is working and not stuck. The estimate is how
 * long the last start-up took on this device (50 s the first time); if it runs over, it says so plainly.
 *
 * `popup`: a centred pop-up over the page, for signed-in screens, where nothing can load until the server
 * answers (an app reopened after a quiet period). It can be sent to the background, which leaves the banner.
 * Otherwise (the sign-in screen) a banner at the top, so the person can type their password meanwhile.
 */
export function ServerWakeNotice({ popup = false }: { popup?: boolean }) {
  const { state, since } = useServerWake();
  const starting = useServerStarting();
  const { secondsLeft, progress, overdue } = useCountdown(starting, since);
  // "Continue in the background" applies to this start-up only; the next one shows the pop-up again.
  const [backgroundedFor, setBackgroundedFor] = useState<number | null>(null);
  const showPopup = popup && starting && backgroundedFor !== since;
  useScrollLock(showPopup);

  if (showPopup) {
    return <div className="modal-backdrop server-wake-backdrop">
      <div className="card server-wake-popup" role="dialog" aria-modal="true" aria-labelledby="server-wake-title" aria-describedby="server-wake-text">
        <span className="server-wake-spinner large" aria-hidden="true" />
        <h2 id="server-wake-title">{overdue ? 'Almost ready…' : 'Server is starting, please wait'}</h2>
        {/* The number changes every second: kept out of what screen readers announce. */}
        <p className="server-wake-big" aria-hidden="true">{overdue ? '…' : `${secondsLeft}s`}</p>
        <ProgressBar progress={progress} overdue={overdue} />
        <p id="server-wake-text" className="muted">{overdue
          ? 'Taking a little longer than usual. Still working, no need to reload or tap again.'
          : 'The server was asleep after a quiet period and is waking up. Your data will appear by itself, no need to reload.'}</p>
        <button type="button" onClick={() => setBackgroundedFor(since)} autoFocus>Continue in the background</button>
      </div>
    </div>;
  }
  if (starting) {
    return <div className="server-wake" role="status">
      <span className="server-wake-spinner" aria-hidden="true" />
      <div>
        <strong>{overdue ? 'Almost ready…' : <>Server starting in <span className="server-wake-count" aria-hidden="true">{secondsLeft}s</span></>}</strong>
        <span>{overdue ? 'Taking a little longer than usual. Still working, no need to tap again.' : 'It was asleep after a quiet period. Keep this screen open; what you send goes through by itself.'}</span>
        <ProgressBar progress={progress} overdue={overdue} />
      </div>
    </div>;
  }
  if (state === 'unreachable') {
    return <div className="server-wake server-wake-error" role="alert">
      <div><strong>Cannot reach the server</strong><span>Check your internet connection, then try again.</span></div>
      <button type="button" className="small" onClick={() => void serverWake.wake()}>Try again</button>
    </div>;
  }
  return null;
}
