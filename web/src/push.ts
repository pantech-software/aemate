// Phone notifications for announcements.
//
// In a browser or the installed web app this uses Web Push through the service worker.
// Inside the AE Global mobile app (a WebView, where Web Push is not available) the native app
// registers for push itself and hands its Expo push token to this page, which saves it for the employee.
import { api, type Session } from './session';
import { isInsideMobileApp } from './download';

// not-configured: the server has no push keys (or the mobile app build has no push project) — nothing the employee can do.
export type PushState = 'checking' | 'unsupported' | 'install-first' | 'off' | 'blocked' | 'on' | 'unavailable' | 'not-configured';

const NATIVE_TOKEN_EVENT = 'ae-native-push-token';
const STORED_KEY = 'ae-push-key';
const listeners = new Set<(state: PushState) => void>();
let current: PushState = 'checking';
const setState = (state: PushState) => { current = state; listeners.forEach(listener => listener(state)); };
export const subscribePushState = (listener: (state: PushState) => void) => { listeners.add(listener); listener(current); return () => { listeners.delete(listener); }; };

const nativeBridge = () => (window as any).ReactNativeWebView as { postMessage: (message: string) => void } | undefined;
const isIos = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const webPushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function base64UrlToBytes(value: string) {
  const padded = (value + '='.repeat((4 - value.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

const remember = (key: string) => { try { localStorage.setItem(STORED_KEY, key); } catch { /* ignore */ } };

async function registerWeb(session: Session, ask: boolean) {
  const { webPushKey } = await api('/employee/push/config', {}, session);
  if (!webPushKey) { console.warn('Phone notifications are off on the server: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set.'); return setState('not-configured'); }
  if (Notification.permission === 'denied') return setState('blocked');
  if (Notification.permission !== 'granted') {
    if (!ask) return setState('off');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return setState(permission === 'denied' ? 'blocked' : 'off');
  }
  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  // A subscription made with another server key cannot receive our messages: replace it.
  const currentKey = subscription?.options?.applicationServerKey;
  if (subscription && currentKey && btoa(String.fromCharCode(...new Uint8Array(currentKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== webPushKey.replace(/=+$/, '')) {
    await subscription.unsubscribe(); subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(webPushKey) });
  await api('/employee/push/devices', { method: 'POST', body: JSON.stringify({ kind: 'web', subscription: subscription.toJSON() }) }, session);
  remember(subscription.endpoint);
  setState('on');
}

/** Ask the native app for its push token; it answers with an event carrying the token or the permission result. */
function registerNative(session: Session, ask: boolean) {
  return new Promise<void>(resolve => {
    const onToken = async (event: Event) => {
      window.removeEventListener(NATIVE_TOKEN_EVENT, onToken);
      const detail = (event as CustomEvent).detail ?? {};
      try {
        if (detail.token) {
          await api('/employee/push/devices', { method: 'POST', body: JSON.stringify({ kind: 'expo', token: detail.token }) }, session);
          remember(detail.token);
          setState('on');
        } else setState(detail.status === 'denied' ? 'blocked' : detail.status === 'unavailable' ? 'not-configured' : 'off');
      } catch { setState('unavailable'); }
      resolve();
    };
    window.addEventListener(NATIVE_TOKEN_EVENT, onToken);
    nativeBridge()?.postMessage(JSON.stringify({ type: 'push-register', ask }));
    // Older app builds do not answer: treat as unavailable after a while.
    window.setTimeout(() => { window.removeEventListener(NATIVE_TOKEN_EVENT, onToken); if (current === 'checking') setState('unsupported'); resolve(); }, 8000);
  });
}

/**
 * Checks whether this device gets notifications and, if permission was already given, makes sure the
 * device is registered for the signed-in employee. With `ask`, asks for permission (call from a tap).
 */
export async function syncPush(session: Session, ask = false) {
  if (session.role !== 'EMPLOYEE') return setState('unsupported');
  try {
    if (isInsideMobileApp()) return await registerNative(session, ask);
    if (!webPushSupported()) return setState(isIos() && !isStandalone() ? 'install-first' : 'unsupported');
    await registerWeb(session, ask);
  } catch (error) {
    console.warn('Notifications could not be set up', error);
    setState(typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'blocked' : 'unavailable');
  }
}

/** On sign-out: stop sending this employee's notifications to this device (best effort, never blocks sign-out for long). */
export async function forgetPushDevice(session: Session) {
  let key: string | null = null;
  try { key = localStorage.getItem(STORED_KEY); localStorage.removeItem(STORED_KEY); } catch { /* ignore */ }
  if (!key || session.role !== 'EMPLOYEE') return;
  await Promise.race([api('/employee/push/devices/remove', { method: 'POST', body: JSON.stringify({ key }) }, session).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2500))]);
  setState('off');
}

/** A notification tap opens /?announcement=<id>#employee-announcements: remember which one to open. */
export function captureAnnouncementFromUrl() {
  const params = new URLSearchParams(location.search);
  const id = params.get('announcement');
  if (!id) return;
  try { sessionStorage.setItem('ae-open-announcement', id); } catch { /* ignore */ }
  params.delete('announcement');
  history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash || '#employee-announcements'}`);
}

/** A new announcement arrived while the app is open (from the service worker, or the mobile app). */
export const ANNOUNCEMENT_PUSH_EVENT = 'ae-announcement-push';
if (typeof window !== 'undefined') {
  navigator.serviceWorker?.addEventListener('message', event => {
    const data = event.data ?? {};
    if (data.type === 'ae-announcement-push') window.dispatchEvent(new Event(ANNOUNCEMENT_PUSH_EVENT));
    if (data.type === 'ae-open-url' && typeof data.url === 'string') {
      try { if (new URL(data.url).origin === location.origin) location.assign(data.url); } catch { /* ignore */ }
    }
  });
}
