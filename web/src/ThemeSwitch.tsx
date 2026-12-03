import { useEffect, useRef, useState } from 'react';
import { currentTheme, setThemeChoice, subscribeTheme, themeChoice, type Theme, type ThemeChoice } from './theme';

const SunIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></svg>;
const MoonIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" /></svg>;
const DeviceIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></svg>;
const CheckIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;

const OPTIONS: Array<{ value: ThemeChoice; label: string; icon: () => JSX.Element }> = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'Match device', icon: DeviceIcon }
];

/** Top bar button: shows the current look (sun or moon) and opens Light / Dark / Match device. */
export function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
  const [theme, setTheme] = useState<Theme>(currentTheme);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeTheme((nextChoice, nextTheme) => { setChoice(nextChoice); setTheme(nextTheme); }), []);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    // Focus the selected option so the keyboard can move through the list.
    wrap.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const choose = (value: ThemeChoice) => { setThemeChoice(value); setOpen(false); button.current?.focus(); };
  const onMenuKey = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return <div className="theme-switch" ref={wrap}>
    <button ref={button} type="button" className="icon-button theme-button" aria-haspopup="menu" aria-expanded={open} aria-label={`Appearance: ${choice === 'system' ? `match device (${theme})` : theme}`} title="Appearance" onClick={() => setOpen(value => !value)}>
      <span className={`theme-icon ${theme}`}><SunIcon /><MoonIcon /></span>
    </button>
    {open && <div className="theme-menu" role="menu" aria-label="Appearance" onKeyDown={onMenuKey}>
      <p className="theme-menu-title">Appearance</p>
      {OPTIONS.map(option => <button key={option.value} type="button" role="menuitemradio" aria-checked={choice === option.value} className={choice === option.value ? 'selected' : ''} onClick={() => choose(option.value)}>
        <span className="theme-option-icon"><option.icon /></span>
        <span className="theme-option-label">{option.label}{option.value === 'system' && <small>Now {resolveLabel(theme, choice)}</small>}</span>
        {choice === option.value && <span className="theme-check"><CheckIcon /></span>}
      </button>)}
    </div>}
  </div>;
}

const resolveLabel = (theme: Theme, choice: ThemeChoice) => choice === 'system' ? theme : window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
