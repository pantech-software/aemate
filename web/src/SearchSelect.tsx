import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isSheetLayout, useScrollLock } from './scrollLock';

export type SelectOption = { value: string; label: string; hint?: string; disabled?: boolean };

/**
 * Searchable dropdown that looks the same on every browser and phone.
 * Desktop: anchored popover. Phones: bottom sheet. Keyboard: ↑/↓, Enter, Esc, type to search.
 */
export function SearchSelect({ value, onChange, options, placeholder = 'Select…', searchPlaceholder = 'Search…', label, required, id, name, emptyText = 'No matches' }: {
  value: string; onChange: (value: string) => void; options: SelectOption[]; placeholder?: string; searchPlaceholder?: string; label?: string; required?: boolean; id?: string; name?: string; emptyText?: string;
}) {
  // Short lists (status, type) don't need a search box.
  const searchable = options.length > 7;
  const [open, setOpen] = useState(false);
  // On phones the list opens as a sheet over the page: keep the page still behind it.
  useScrollLock(open && isSheetLayout());
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const autoId = useId();
  const listId = `${id ?? autoId}-list`;
  const selected = options.find(option => option.value === value);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? options.filter(option => `${option.label} ${option.hint ?? ''} ${option.value}`.toLowerCase().includes(term)) : options;
  }, [options, query]);

  const close = () => { setOpen(false); setQuery(''); };
  const choose = (option: SelectOption) => { if (option.disabled) return; onChange(option.value); close(); };

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, filtered.findIndex(option => option.value === value)));
    // Focus search after the panel renders (phones: avoid jumping before the sheet is visible).
    const timer = window.setTimeout(() => (searchable ? search.current : list.current)?.focus(), 30);
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', onPointer);
    return () => { window.clearTimeout(timer); document.removeEventListener('pointerdown', onPointer); };
  }, [open]);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) { if (['ArrowDown', 'Enter', ' '].includes(event.key)) { event.preventDefault(); setOpen(true); } return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(index => Math.min(filtered.length - 1, index + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(index => Math.max(0, index - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); if (filtered[active]) choose(filtered[active]); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') close();
  };

  return <div className={`search-select${open ? ' open' : ''}`} ref={root} onKeyDown={onKeyDown}>
    <button type="button" id={id} className="search-select-trigger" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={label} onClick={() => (open ? close() : setOpen(true))}>
      <span className={selected ? 'search-select-value' : 'search-select-placeholder'}>
        {selected ? <>{selected.label}{selected.hint && <small>{selected.hint}</small>}</> : placeholder}
      </span>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.5l5 5 5-5" /></svg>
    </button>
    {/* Keeps native form validation working for required pickers. */}
    {(required || name) && <input className="search-select-required" tabIndex={-1} aria-hidden="true" name={name} value={value} onChange={() => undefined} required={required} />}
    {open && <>
      <div className="search-select-backdrop" onClick={event => { event.preventDefault(); close(); }} />
      <div className={`search-select-panel${searchable ? " searchable" : ""}`} role="dialog" aria-label={label ?? placeholder} onClick={event => { if (!(event.target as HTMLElement).closest("input")) event.preventDefault(); }}>
        <div className="search-select-sheet-head"><strong>{label ?? placeholder}</strong><button type="button" className="icon-button" aria-label="Close" onClick={close}>×</button></div>
        {searchable && <div className="search-select-search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2L17 17" /></svg>
          <input ref={search} value={query} onChange={event => setQuery(event.target.value)} placeholder={searchPlaceholder} aria-controls={listId} aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined} autoComplete="off" spellCheck={false} />
        </div>}
        <ul ref={list} id={listId} role="listbox" tabIndex={-1} className="search-select-list">
          {filtered.length ? filtered.map((option, index) => <li
            key={option.value}
            id={`${listId}-${index}`}
            data-index={index}
            role="option"
            aria-selected={option.value === value}
            aria-disabled={option.disabled}
            className={[index === active ? 'active' : '', option.value === value ? 'selected' : '', option.disabled ? 'disabled' : ''].filter(Boolean).join(' ')}
            onMouseEnter={() => setActive(index)}
            onClick={event => { event.preventDefault(); choose(option); }}
          >
            <span>{option.label}{option.hint && <small>{option.hint}</small>}</span>
            {option.value === value && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>}
          </li>) : <li className="search-select-empty">{emptyText}</li>}
        </ul>
      </div>
    </>}
  </div>;
}

/** Options for an employee picker: "Manjeet Sharma" with "AE0101 · Department" underneath. */
export const employeeOptions = (employees: any[]): SelectOption[] => employees.map(employee => ({
  value: employee.employeeId,
  label: employee.name,
  hint: [employee.employeeId, employee.department, employee.status && employee.status !== 'ACTIVE' ? 'disabled' : ''].filter(Boolean).join(' · ')
}));
