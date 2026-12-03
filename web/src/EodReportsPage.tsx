import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DatePicker, MonthPicker } from './DatePicker';
import { SearchSelect, employeeOptions } from './SearchSelect';
import type { Session } from './session';
import { businessDate, businessMonth, formatDate, formatDateTime, formatMonth, periodRange, PERIOD_OPTIONS, type Period } from './dates';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';

type Props = { session: Session; onLogout: () => void; onNavigate: (page: any) => void; api: (path: string, init?: RequestInit, session?: Session) => Promise<any>; Shell?: any; employee?: boolean };
type Draft = { id?: string; reportDate: string; title: string; reportContent: string };

const blank = (): Draft => ({ reportDate: businessDate(), title: '', reportContent: '' });
const NO_FILTERS = { search: '', employeeId: '', period: '' as '' | Period, day: '', month: '', status: '', source: '' };
const EOD_PERIODS = [{ value: '', label: 'All dates' }, ...PERIOD_OPTIONS];
const statusTag = (status: string) => <span className={`tag ${status === 'SUBMITTED' ? 'tag-good' : 'tag-warn'}`}>{status === 'SUBMITTED' ? 'Submitted' : 'Draft'}</span>;

/** Debounced copy of a value, so typing in the search box does not send a request per keystroke. */
function useDebounced<T>(value: T, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(value), delay); return () => window.clearTimeout(timer); }, [value, delay]);
  return debounced;
}

export default function EodReportsPage({ session, api, employee = false }: Props) {
  const [rows, setRows] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft>(blank);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<any>(null);
  const editor = useRef<HTMLDivElement>(null);

  const search = useDebounced(filters.search);
  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    const { period, day, month, ...rest } = { ...filters, search };
    Object.entries(rest).forEach(([key, value]) => value && params.set(key, value));
    if (period) {
      const range = periodRange(period, day || businessDate(), month || businessMonth());
      if (range.singleDay) params.set('date', range.from); else { params.set('from', range.from); params.set('to', range.to); }
    }
    return `?${params}`;
  }, [filters.employeeId, filters.period, filters.day, filters.month, filters.status, filters.source, search, page]);

  const load = async () => {
    setLoading(true);
    try { const result = await api(`${employee ? '/employee/eod-reports' : '/admin/eod-reports'}${query}`, {}, session); setRows(result.rows ?? []); setPages(result.pages || 1); setTotal(result.total ?? 0); }
    catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [query]);
  useEffect(() => { if (!employee) void api('/admin/employees', {}, session).then(list => setEmployees(list ?? [])).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);
  const filter = (patch: Partial<typeof NO_FILTERS>) => { setFilters(current => ({ ...current, ...patch })); setPage(1); };

  // Employee: write / continue a draft.
  const editDraft = async (report: any) => {
    if (draft.reportContent.trim() && draft.id !== report.id && !await confirmDialog({ title: 'Open this draft?', message: 'What you are writing now has not been saved and will be replaced by this draft.', confirmLabel: 'Open draft', cancelLabel: 'Keep writing' })) return;
    setDraft({ id: report.id, reportDate: report.reportDate, title: report.title || '', reportContent: report.reportContent || '' });
    editor.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const save = async (status: 'DRAFT' | 'SUBMITTED') => {
    setSaving(true); setMessage(''); setError('');
    try {
      const body = JSON.stringify({ reportDate: draft.reportDate, title: draft.title, reportContent: draft.reportContent, status });
      if (draft.id) await api(`/eod-reports/${draft.id}`, { method: 'PATCH', body }, session);
      else await api('/employee/eod-reports', { method: 'POST', body }, session);
      setMessage(status === 'SUBMITTED' ? 'Report submitted.' : 'Draft saved. You can finish it later.');
      setDraft(blank()); await load();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  const remove = async (report: any) => {
    if (!await confirmDialog({ title: 'Delete this report?', message: `${report.employeeName || report.employeeId}'s report for ${formatDate(report.reportDate)} will be removed permanently.`, confirmLabel: 'Delete report', danger: true })) return;
    try { await api(`/admin/eod-reports/${report.id}`, { method: 'DELETE' }, session); setMessage('Report deleted.'); setViewing(null); await load(); } catch (e) { setError((e as Error).message); }
  };

  return <Shell title="EOD reports" session={session}>
    <PageHeader eyebrow="DAILY WORK" title={employee ? 'My EOD reports' : 'EOD reports'} subtitle={employee ? 'Write a short summary of your day before you leave.' : 'Daily work reports from every employee.'} />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    {employee && <div className="card" ref={editor}>
      <div className="card-head"><h2>{draft.id ? 'Continue draft' : "Today's report"}</h2>{draft.id && <button className="small" onClick={() => setDraft(blank())}>Start a new report</button>}</div>
      <div className="form-grid">
        <label>Report date<DatePicker label="Report date" value={draft.reportDate} max={businessDate()} onChange={value => setDraft({ ...draft, reportDate: value })} required /></label>
        <label>Title (optional)<input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="Daily outreach and applications" maxLength={160} /></label>
        <label className="span-all">Work summary<textarea rows={10} value={draft.reportContent} onChange={event => setDraft({ ...draft, reportContent: event.target.value })} placeholder={'Agents reached: 41\nProposals sent: 13\n\nOther work:\n- Followed up on pending applications'} /></label>
      </div>
      <div className="form-actions">
        <button onClick={() => void save('DRAFT')} disabled={saving}>Save draft</button>
        <button className="primary" onClick={() => void save('SUBMITTED')} disabled={saving || !draft.reportContent.trim()}>{saving ? 'Saving…' : 'Submit report'}</button>
      </div>
    </div>}

    <div className="card">
      <div className="card-head"><h2>{employee ? 'My reports' : 'All reports'}</h2>{!loading && <span className="muted">{total} report{total === 1 ? '' : 's'}{filters.period ? ` · ${filters.period === 'day' ? formatDate(filters.day || businessDate(), { weekday: false }) : filters.period === 'pick-month' ? formatMonth(filters.month || businessMonth()) : EOD_PERIODS.find(option => option.value === filters.period)?.label.toLowerCase()}` : ''}</span>}</div>
      <div className="toolbar">
        {!employee && <label className="grow">Search<input type="search" value={filters.search} placeholder="Name or employee ID" onChange={event => filter({ search: event.target.value, employeeId: '' })} /></label>}
        {!employee && <label>Employee<SearchSelect label="Employee" value={filters.employeeId} onChange={value => filter({ employeeId: value, search: '' })} searchPlaceholder="Search name or ID" options={[{ value: '', label: 'All employees' }, ...employeeOptions(employees)]} /></label>}
        <label>Period<SearchSelect label="Period" value={filters.period} onChange={value => filter({ period: value as Period | '' })} options={EOD_PERIODS} /></label>
        {filters.period === 'day' && <label>Day<DatePicker label="Day" value={filters.day || businessDate()} max={businessDate()} onChange={value => value && filter({ day: value })} /></label>}
        {filters.period === 'pick-month' && <label>Month<MonthPicker label="Month" value={filters.month || businessMonth()} max={businessMonth()} onChange={value => filter({ month: value })} /></label>}
        <label>Status<SearchSelect label="Status" value={filters.status} onChange={value => filter({ status: value })} options={[{ value: '', label: 'All' }, { value: 'SUBMITTED', label: 'Submitted' }, { value: 'DRAFT', label: 'Draft' }]} /></label>
        {JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) && <div className="toolbar-buttons"><button className="small" onClick={() => filter(NO_FILTERS)}>Clear filters</button></div>}
      </div>
      {loading ? <Empty>Loading…</Empty> : rows.length ? <ul className="report-list">{rows.map(report => <li key={report.id}>
        <button type="button" className="report-row" onClick={() => report.status === 'DRAFT' && employee ? editDraft(report) : setViewing(report)}>
          <span className="report-row-head">
            <strong>{formatDate(report.reportDate)}{!employee && ` · ${report.employeeName || report.employeeId}`}</strong>
            {statusTag(report.status)}
          </span>
          {report.title && <span className="report-title">{report.title}</span>}
          <span className="muted report-snippet">{report.reportContent || '(empty draft)'}</span>
          <small className="muted">{!employee && `${report.employeeId} · `}{report.submittedAt ? `Submitted ${formatDateTime(report.submittedAt)}` : 'Not submitted yet'}{report.source === 'whatsapp_migration' ? ' · imported from WhatsApp' : ''}</small>
        </button>
      </li>)}</ul> : <Empty>{employee ? 'No reports yet.' : 'No reports match these filters.'}</Empty>}
      {pages > 1 && <div className="pagination"><button className="small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="muted">Page {page} of {pages}</span><button className="small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
    </div>

    {viewing && <ReportModal report={viewing} admin={!employee} session={session} api={api} onClose={() => setViewing(null)} onDelete={() => void remove(viewing)} onSaved={async () => { setViewing(null); setMessage('Report updated.'); await load(); }} />}
  </Shell>;
}

function ReportModal({ report, admin, session, api, onClose, onDelete, onSaved }: { report: any; admin: boolean; session: Session; api: Props['api']; onClose: () => void; onDelete: () => void; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(report.title || '');
  const [content, setContent] = useState(report.reportContent || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true); setError('');
    try { await api(`/eod-reports/${report.id}`, { method: 'PATCH', body: JSON.stringify({ title, reportContent: content }) }, session); await onSaved(); }
    catch (e) { setError((e as Error).message); setSaving(false); }
  };
  return <Modal eyebrow={`${formatDate(report.reportDate)}${admin ? ` · ${report.employeeName || report.employeeId}` : ''}`} title={report.title || 'EOD report'} onClose={onClose} wide>
    <Notice kind="error">{error}</Notice>
    {editing ? <div className="form-grid">
      <label className="span-all">Title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
      <label className="span-all">Work summary<textarea rows={14} value={content} onChange={event => setContent(event.target.value)} /></label>
      <div className="form-actions span-all"><button onClick={() => setEditing(false)}>Cancel</button><button className="primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button></div>
    </div> : <>
      <pre className="report-content">{report.reportContent || '(empty draft)'}</pre>
      <p className="muted">{report.submittedAt ? `Submitted ${formatDateTime(report.submittedAt)}` : 'Draft'}</p>
      <div className="form-actions">
        {admin && <button className="danger" onClick={onDelete}>Delete</button>}
        {admin && <button onClick={() => setEditing(true)}>Edit</button>}
        <button className="primary" onClick={onClose}>Close</button>
      </div>
    </>}
  </Modal>;
}
