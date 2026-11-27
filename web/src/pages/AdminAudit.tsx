import React, { useEffect, useState } from 'react';
import { SearchSelect } from '../SearchSelect';
import { api, type Session } from '../session';
import { formatDateTime, formatTime } from '../dates';
import { Notice, PageHeader, Shell } from '../Shell';

const shift = (record: any) => record ? `${record.date ?? ''} ${record.punchInAt ? formatTime(record.punchInAt) : '--'}–${record.punchOutAt ? formatTime(record.punchOutAt) : '--'}${record.status ? ` ${record.status}` : ''}`.trim() : 'no record';
const describe = (metadata: unknown) => {
  if (!metadata || typeof metadata !== 'object') return '';
  const data = metadata as Record<string, any>;
  const parts = Object.entries(data).filter(([, value]) => value !== undefined && value !== null && typeof value !== 'object').map(([key, value]) => `${key}: ${value}`);
  // Attendance corrections keep a before/after snapshot.
  if ('before' in data || 'after' in data) parts.unshift(`before: ${shift(data.before)} → after: ${shift(data.after)}`);
  if (Array.isArray(data.fields) && data.fields.length) parts.push(`fields: ${data.fields.join(', ')}`);
  if (Array.isArray(data.affectedPayroll) && data.affectedPayroll.length) parts.push(`payroll reopened: ${data.affectedPayroll.map((item: any) => item.period).join(', ')}`);
  return parts.join(' · ');
};

export default function AdminAudit({ session }: { session: Session }) {
  const [rows, setRows] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState('100');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = async () => {
    setLoading(true); setError('');
    const params = new URLSearchParams({ limit });
    if (search.trim()) params.set('search', search.trim());
    try { setRows(await api(`/admin/audit-logs?${params}`, {}, session)); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [limit]);
  return <Shell title="Audit log" session={session}>
    <PageHeader eyebrow="SECURITY" title="Audit log" subtitle="Sign-ins, punches, corrections and administrative changes, newest first." />
    <div className="card">
      <form className="toolbar" onSubmit={(event: React.FormEvent) => { event.preventDefault(); void load(); }}>
        <label className="grow">Search<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Actor, action (e.g. PUNCH_IN) or target" /></label>
        <label>Show<SearchSelect label="Show" value={limit} onChange={setLimit} options={[{ value: '100', label: 'Last 100' }, { value: '250', label: 'Last 250' }, { value: '500', label: 'Last 500' }]} /></label>
        <div className="toolbar-buttons"><button className="small" type="submit">Search</button></div>
      </form>
      <Notice kind="error">{error}</Notice>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>
        {loading ? <tr><td colSpan={5}>Loading…</td></tr> : rows.length ? rows.map(row => <tr key={row._id}>
          <td data-label="When">{formatDateTime(row.timestamp)}</td>
          <td data-label="Who"><strong>{row.actor}</strong><br /><small className="muted">{row.actorRole}{row.ip ? ` · ${row.ip}` : ''}</small></td>
          <td data-label="Action"><code>{row.action}</code></td>
          <td data-label="Target">{row.target || '--'}</td>
          <td data-label="Details"><small>{describe(row.metadata) || '--'}</small></td>
        </tr>) : <tr><td colSpan={5}>No matching entries.</td></tr>}
      </tbody></table></div>
    </div>
  </Shell>;
}
