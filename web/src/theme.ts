// Light / dark appearance. The choice is kept per device; "system" follows the phone or computer setting.
// index.html applies the saved choice before the first paint (no flash); this module keeps it in step afterwards.
export type ThemeChoice = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

const KEY = 'ae-theme';
// Browser / status bar colour for each theme (matches the top bar).
const BAR_COLOR: Record<Theme, string> = { light: '#ffffff', dark: '#111a2b' };
const listeners = new Set<(choice: ThemeChoice, theme: Theme) => void>();
const systemDark = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function themeChoice(): ThemeChoice {
  try { const saved = localStorage.getItem(KEY); return saved === 'light' || saved === 'dark' ? saved : 'system'; } catch { return 'system'; }
}
export const resolveTheme = (choice: ThemeChoice): Theme => choice === 'system' ? (systemDark?.matches ? 'dark' : 'light') : choice;
export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function apply(choice: ThemeChoice, animate: boolean) {
  const theme = resolveTheme(choice);
  const root = document.documentElement;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (animate && !reduceMotion && root.dataset.theme !== theme) {
    // Colours fade for a moment instead of jumping; the class is removed so normal hovers stay instant.
    root.classList.add('theme-switching');
    window.setTimeout(() => root.classList.remove('theme-switching'), 320);
  }
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', BAR_COLOR[theme]));
  listeners.forEach(listener => listener(choice, theme));
  // Inside the phone app: tell it, so its status bar icons stay visible on the top bar.
  try { (window as any).ReactNativeWebView?.postMessage(JSON.stringify({ type: 'theme', theme })); } catch { /* not in the app */ }
}

export function setThemeChoice(choice: ThemeChoice) {
  try { if (choice === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); } catch { /* private mode: still applies for this visit */ }
  apply(choice, true);
}

export function subscribeTheme(listener: (choice: ThemeChoice, theme: Theme) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Call once at start-up: applies the saved choice and follows system changes while the choice is "system". */
export function initTheme() {
  apply(themeChoice(), false);
  systemDark?.addEventListener('change', () => { if (themeChoice() === 'system') apply('system', true); });
  // Another tab changed the choice.
  window.addEventListener('storage', event => { if (event.key === KEY) apply(themeChoice(), true); });
}
