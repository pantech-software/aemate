import React, { useEffect, useState } from 'react';
import { api, type Session } from '../session';
import { formatDateTime, formatMonth } from '../dates';
import { confirmDialog, Modal, Notice } from '../Shell';

type Row = { employeeId: string; name: string; opening: number | null; paid: number | null; unpaid: number | null; closing: number | null; adjusted?: number };
const days = (value: number) => `${value} day${Math.abs(value) === 1 ? '' : 's'}`;
const signed = (value: number) => `${value > 0 ? '+' : '−'}${days(Math.abs(value))}`;

/** Admin: add or remove paid leave days for one employee in a month, with a reason; past changes can be undone. */
export function PaidLeaveEditor({ session, row, month, onClose, onSaved }: { session: Session; row: Row; month: string; onClose: () => void; onSaved: (message: string) => void }) {
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState('1');
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState<any[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = () => api(`/admin/leaves/balances/${encodeURIComponent(row.employeeId)}/adjustments`, {}, session).then(setHistory).catch(() => setHistory([]));
  useEffect(() => { void loadHistory(); }, []);

  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0 && value <= 60 && Number.isInteger(value * 2);
  const change = valid ? (mode === 'add' ? value : -value) : 0;
  const current = row.closing ?? 0;
  const after = Math.max(0, current + change);

  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (!valid) return setError('Enter a whole or half number of days, up to 60.');
    if (reason.trim().length < 3) return setError('Add a short reason, for example “Balance carried from before the app”.');
    setSaving(true);
    try {
      const result = await api(`/admin/leaves/balances/${encodeURIComponent(row.employeeId)}/adjustments`, { method: 'POST', body: JSON.stringify({ month, days: change, reason: reason.trim() }) }, session);
      onSaved(`${row.name}: ${signed(change)} paid leave in ${formatMonth(month)}. ${days(result.balance?.closing ?? after)} left now. Payroll from ${formatMonth(month)} will need review.`);
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  const undo = async (item: any) => {
    if (!await confirmDialog({ title: 'Undo this change?', message: `${signed(item.days)} for ${formatMonth(item.month)} (“${item.reason}”) will be removed from ${row.name}'s balance.`, confirmLabel: 'Undo change', danger: true })) return;
    setError('');
    try {
      await api(`/admin/leaves/balances/${encodeURIComponent(row.employeeId)}/adjustments/${item._id}`, { method: 'DELETE' }, session);
      onSaved(`${row.name}: change of ${signed(item.days)} for ${formatMonth(item.month)} undone.`);
    } catch (e) { setError((e as Error).message); }
  };

  return <Modal eyebrow={`PAID LEAVE · ${formatMonth(month).toUpperCase()}`} title={row.name} onClose={onClose}>
    <div className="pl-edit">
      <div className="pl-edit-now">
        <div><span>Left now</span><strong>{current}</strong></div>
        <div><span>Available this month</span><strong>{row.opening ?? '--'}</strong></div>
        <div><span>Taken</span><strong>{row.paid ?? 0}</strong></div>
        {!!row.adjusted && <div><span>Changed by admin</span><strong className={row.adjusted > 0 ? 'good' : 'bad'}>{row.adjusted > 0 ? '+' : ''}{row.adjusted}</strong></div>}
      </div>
      <form className="pl-edit-form" onSubmit={save}>
        <div className="segmented" role="tablist" aria-label="Change">
          <button type="button" role="tab" aria-selected={mode === 'add'} className={mode === 'add' ? 'active' : ''} onClick={() => setMode('add')}>Add days</button>
          <button type="button" role="tab" aria-selected={mode === 'remove'} className={mode === 'remove' ? 'active' : ''} onClick={() => setMode('remove')}>Remove days</button>
        </div>
        <label>Days<input type="number" inputMode="decimal" min={0.5} max={60} step={0.5} value={amount} onChange={event => setAmount(event.target.value)} required /></label>
        <label>Reason<input value={reason} onChange={event => setReason(event.target.value)} maxLength={300} placeholder="e.g. Balance carried from before the app" required /></label>
        {valid && <p className="pl-edit-preview">{current} → <strong className={change > 0 ? 'good' : 'bad'}>{after}</strong> day{after === 1 ? '' : 's'} left{row.unpaid && change > 0 ? <small> Added days first cover this month's LOP leave ({row.unpaid}), so fewer may show as left.</small> : null}{mode === 'remove' && current + change < 0 ? <small> The balance cannot go below 0.</small> : null}</p>}
        <p className="hint">The change counts from {formatMonth(month)} and carries forward. Payroll from that month is sent back for review.</p>
        <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
        <div className="form-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={saving || !valid}>{saving ? 'Saving…' : mode === 'add' ? `Add ${valid ? days(value) : 'days'}` : `Remove ${valid ? days(value) : 'days'}`}</button></div>
      </form>
      <div className="pl-edit-history">
        <h3>Changes by admins</h3>
        {history === null ? <p className="muted">Loading…</p> : history.length ? <ul>{history.map(item => <li key={item._id}>
          <span className={`pl-edit-amount ${item.days > 0 ? 'good' : 'bad'}`}>{item.days > 0 ? '+' : '−'}{Math.abs(item.days)}</span>
          <span className="pl-edit-what"><strong>{item.reason}</strong><small className="muted">{formatMonth(item.month)} · by {item.createdBy || 'admin'} · {formatDateTime(item.createdAt)}</small></span>
          <button type="button" className="small ghost" onClick={() => void undo(item)}>Undo</button>
        </li>)}</ul> : <p className="muted">No changes yet. The balance is 1 day earned each month, minus paid leave taken.</p>}
      </div>
    </div>
  </Modal>;
}
