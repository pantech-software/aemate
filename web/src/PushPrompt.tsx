import { useEffect, useState } from 'react';
import type { Session } from './session';
import { subscribePushState, syncPush, type PushState } from './push';

const BellIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 4.2 1.4 6 2.2 6.8a.5.5 0 0 1-.35.85H4.15a.5.5 0 0 1-.35-.85C4.6 16 6 14.2 6 10Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>;

/** Shown until notifications are on: a button to turn them on, or how to do it on this device. */
export function PushPrompt({ session, compact = false }: { session: Session; compact?: boolean }) {
  const [state, setState] = useState<PushState>('checking');
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribePushState(setState), []);
  if (!['off', 'blocked', 'install-first', 'not-configured', 'unavailable'].includes(state)) return null;

  const turnOn = async () => { setBusy(true); try { await syncPush(session, true); } finally { setBusy(false); } };
  const text = state === 'off' ? { title: 'Get notified on this phone', body: 'See new announcements in your phone’s notifications, even when the app is closed.' }
    : state === 'blocked' ? { title: 'Notifications are blocked', body: 'Allow notifications for AE Global Attendance in your phone or browser settings, then come back here.' }
    : state === 'install-first' ? { title: 'Add the app to your Home Screen', body: 'On iPhone, notifications work in the installed app: tap Share, then “Add to Home Screen”, and open it from there.' }
    : state === 'not-configured' ? { title: 'Phone notifications are not switched on yet', body: 'Your admin needs to switch on phone notifications. New announcements will still show here and on the bell.' }
    : { title: 'Notifications could not be set up', body: 'Check your internet connection and try again.' };

  return <div className={`push-prompt${compact ? ' compact' : ''}${state === 'blocked' ? ' blocked' : ''}${state === 'not-configured' ? ' muted-prompt' : ''}`}>
    <span className="push-prompt-icon" aria-hidden="true"><BellIcon /></span>
    <span className="push-prompt-text"><strong>{text.title}</strong>{!compact || state !== 'off' ? <span>{text.body}</span> : null}</span>
    {state === 'off' && <button type="button" className="primary small" disabled={busy} onClick={() => void turnOn()}>{busy ? 'Turning on…' : 'Turn on'}</button>}
    {state === 'unavailable' && <button type="button" className="small" disabled={busy} onClick={() => void turnOn()}>{busy ? 'Trying…' : 'Try again'}</button>}
  </div>;
}
