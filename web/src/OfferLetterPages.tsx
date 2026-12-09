import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, authorizedFetch, downloadFile, readCached, uploadFile, type Session } from './session';
import { confirmDialog, Empty, Modal, Notice, PageHeader, Shell } from './Shell';
import { SearchSelect, employeeOptions } from './SearchSelect';
import { formatDateTime } from './dates';
import { isInsideMobileApp } from './download';
import { markOfferLettersSeen } from './NotificationBell';

// Must match the server limit (backend/src/offerLetters.ts).
const MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_TITLE = 'Offer letter';

type Letter = {
  _id: string; employeeId?: string; employeeName?: string; title: string; fileName: string; size: number; uploadedBy?: string; createdAt: string;
  employeeNotifiedAt?: string; employeeSeenAt?: string; employeeDownloadedAt?: string;
  pushStats?: { devices?: number; delivered?: number; failed?: number };
};

const fileSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const fileProblem = (file: File | null) => {
  if (!file) return 'Choose the offer letter PDF.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_BYTES) return `This file is ${fileSize(file.size)}. The limit is 5 MB: compress the PDF and try again.`;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'Only PDF files can be uploaded. Save the offer letter as a PDF first.';
  return '';
};
// Mobile Chrome and the mobile app cannot draw a PDF inside the page: there, View is replaced by Download.
const canViewInline = () => !isInsideMobileApp() && (typeof navigator === 'undefined' || (navigator as any).pdfViewerEnabled !== false);

/** Shows a PDF from the API inside a modal. The file is fetched with the signed-in session and never cached. */
function LetterPreview({ path, letter, eyebrow, onClose, onDownload, children }: { path: string; letter: Letter; eyebrow: string; onClose: () => void; onDownload: () => Promise<void>; children?: React.ReactNode }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let objectUrl = ''; let cancelled = false;
    (async () => {
      const response = await authorizedFetch(path);
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || `Could not load the offer letter (${response.status})`); }
      const blob = await response.blob();
      if (cancelled) return;
      objectUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      setUrl(objectUrl);
    })().catch(e => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path]);
  const download = async () => { setBusy(true); try { await onDownload(); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusy(false); } };
  return <Modal wide eyebrow={eyebrow} title={letter.title} onClose={onClose}>
    {children}
    <Notice kind="error">{error}</Notice>
    {!error && (url ? <iframe className="slip-preview-frame" src={`${url}#view=FitH`} title={letter.title} /> : <div className="slip-preview-frame slip-preview-empty">Loading offer letter…</div>)}
    <div className="form-actions slip-preview-actions">
      {url && <a className="button" href={url} target="_blank" rel="noopener">Open in new tab</a>}
      <button type="button" className="primary" disabled={busy} onClick={() => void download()}>{busy ? 'Downloading…' : 'Download'}</button>
    </div>
  </Modal>;
}

// ---- admin --------------------------------------------------------------------

function EmployeeStatus({ letter }: { letter: Letter }) {
  if (letter.employeeDownloadedAt) return <><span className="tag tag-good">Downloaded</span><br /><small className="muted">{formatDateTime(letter.employeeDownloadedAt)}</small></>;
  if (letter.employeeSeenAt) return <><span className="tag">Seen</span><br /><small className="muted">{formatDateTime(letter.employeeSeenAt)}</small></>;
  return <span className="tag tag-warn">Not opened yet</span>;
}
const phoneNote = (letter: Letter) => {
  const stats = letter.pushStats;
  if (!stats) return 'In-app notification';
  if (!stats.devices) return 'In-app only (notifications not turned on)';
  return stats.delivered ? `Sent to ${stats.delivered} device${stats.delivered === 1 ? '' : 's'}` : 'Phone notification failed; shown in app';
};

export function AdminOfferLetterPage({ session }: { session: Session }) {
  const [letters, setLetters] = useState<Letter[]>(() => readCached('/admin/offer-letters') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/admin/offer-letters') !== undefined);
  const [employees, setEmployees] = useState<any[]>(() => readCached('/admin/employees') ?? []);
  const [employeeId, setEmployeeId] = useState('');
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<Letter | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async () => setLetters(await api('/admin/offer-letters', {}, session));
  useEffect(() => { void load().catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);
  useEffect(() => { void api('/admin/employees', {}, session).then(list => setEmployees(list ?? [])).catch(e => setError(`Employees could not be loaded: ${e.message}`)); }, []);

  const active = useMemo(() => employees.filter(employee => employee.status === 'ACTIVE'), [employees]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? letters.filter(letter => `${letter.employeeId} ${letter.employeeName} ${letter.title} ${letter.fileName}`.toLowerCase().includes(term)) : letters;
  }, [letters, search]);
  const pickedProblem = file ? fileProblem(file) : '';

  const choose = (picked: File | null) => { setError(''); setFile(picked); };
  const reset = () => { setFile(null); setTitle(DEFAULT_TITLE); setEmployeeId(''); if (fileInput.current) fileInput.current.value = ''; };

  const upload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (uploading) return;
    setError(''); setMessage('');
    const employee = active.find(item => item.employeeId === employeeId);
    if (!employee) { setError('Choose the employee this offer letter is for.'); return; }
    const problem = fileProblem(file);
    if (problem) { setError(problem); return; }
    const name = `${employee.name} (${employee.employeeId})`;
    if (!await confirmDialog({ title: `Share with ${employee.name}?`, message: `“${file!.name}” will be shared with ${name}, who is notified straight away and can view and download it.`, confirmLabel: 'Upload and notify' })) return;
    setUploading(true);
    try {
      await uploadFile(`/admin/employees/${encodeURIComponent(employee.employeeId)}/offer-letters`, file!, 'application/pdf', { 'x-file-name': file!.name, 'x-document-title': title.trim() || DEFAULT_TITLE });
      setMessage(`Offer letter shared with ${employee.name}. They have been notified.`);
      reset();
      await load();
    } catch (e) { setError((e as Error).message); } finally { setUploading(false); }
  };

  const download = (letter: Letter) => downloadFile(`/admin/offer-letters/${letter._id}/file`, letter.fileName);
  const get = async (letter: Letter) => { setBusyId(letter._id); setError(''); try { await download(letter); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusyId(''); } };
  const remove = async (letter: Letter) => {
    if (!await confirmDialog({ title: `Delete “${letter.title}”?`, message: `${letter.employeeName ?? letter.employeeId} will no longer see this offer letter. This cannot be undone; a record of the deletion is kept in the audit log.`, confirmLabel: 'Delete', danger: true })) return;
    setBusyId(letter._id); setError(''); setMessage('');
    try { await api(`/admin/offer-letters/${letter._id}`, { method: 'DELETE' }, session); setMessage('Offer letter deleted.'); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusyId(''); }
  };

  return <Shell title="Offer letters" session={session}>
    <PageHeader eyebrow="ADMINISTRATION" title="Offer letters" subtitle="Upload an employee’s offer letter. They get a notification and can view and download it from the app." />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

    <form className="card" onSubmit={upload}>
      <h2>Upload offer letter</h2>
      <div className="form-grid">
        <label>Employee<SearchSelect label="Employee" value={employeeId} onChange={setEmployeeId} placeholder="Search or choose an employee" searchPlaceholder="Search name or ID" options={employeeOptions(active)} required /></label>
        <label>Title<input value={title} maxLength={120} onChange={event => setTitle(event.target.value)} placeholder={DEFAULT_TITLE} /></label>
        <label className={`file-drop span-all${file && !pickedProblem ? ' has-file' : ''}`}
          onDragOver={event => { event.preventDefault(); }}
          onDrop={event => { event.preventDefault(); choose(event.dataTransfer.files?.[0] ?? null); }}>
          <span>PDF file</span>
          <input ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={event => choose(event.target.files?.[0] ?? null)} />
          <span className="file-drop-text">{file ? <><strong>{file.name}</strong> · {fileSize(file.size)}</> : <>Choose a PDF or drop it here · up to 5 MB</>}</span>
        </label>
        {pickedProblem && <p className="hint span-all file-problem" role="alert">{pickedProblem}</p>}
      </div>
      <div className="form-actions">
        {file && <button type="button" disabled={uploading} onClick={reset}>Clear</button>}
        <button className="primary" type="submit" disabled={uploading || !!pickedProblem}>{uploading ? 'Uploading…' : 'Upload and notify'}</button>
      </div>
    </form>

    <div className="card">
      <div className="toolbar">
        <label className="grow">Search<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Employee, ID or file name" /></label>
      </div>
      <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Employee</th><th>Document</th><th>Shared</th><th>Employee</th><th>Actions</th></tr></thead><tbody>
        {!loaded ? <tr><td colSpan={5}>Loading…</td></tr> : visible.length ? visible.map(letter => <tr key={letter._id}>
          <td data-label="Employee"><strong>{letter.employeeName ?? letter.employeeId}</strong><br /><small className="muted">{letter.employeeId}</small></td>
          <td data-label="Document" className="cell-wide"><strong>{letter.title}</strong><br /><small className="muted">{letter.fileName} · {fileSize(letter.size)}</small></td>
          <td data-label="Shared">{formatDateTime(letter.createdAt)}<br /><small className="muted">by {letter.uploadedBy} · {phoneNote(letter)}</small></td>
          <td data-label="Employee" className="cell-badge"><EmployeeStatus letter={letter} /></td>
          <td data-label="Actions"><div className="row-actions">
            {canViewInline() && <button className="small" onClick={() => setViewing(letter)}>View</button>}
            <button className="small" disabled={busyId === letter._id} onClick={() => void get(letter)}>Download</button>
            <button className="small danger" disabled={busyId === letter._id} onClick={() => void remove(letter)}>Delete</button>
          </div></td>
        </tr>) : <tr><td colSpan={5}>{letters.length ? 'No offer letters match.' : 'No offer letters uploaded yet.'}</td></tr>}
      </tbody></table></div>
    </div>

    {viewing && <LetterPreview path={`/admin/offer-letters/${viewing._id}/file?inline=1`} letter={viewing} eyebrow={`${viewing.employeeName ?? ''} · ${viewing.employeeId}`} onClose={() => setViewing(null)} onDownload={() => download(viewing)}>
      <div className="slip-preview-summary"><EmployeeStatus letter={viewing} /><span>Shared {formatDateTime(viewing.createdAt)} by {viewing.uploadedBy}</span></div>
    </LetterPreview>}
  </Shell>;
}

// ---- employee -----------------------------------------------------------------

export function EmployeeOfferLetterPage({ session }: { session: Session }) {
  const [letters, setLetters] = useState<Letter[]>(() => readCached('/employee/offer-letters') ?? []);
  const [loaded, setLoaded] = useState(() => readCached('/employee/offer-letters') !== undefined);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [viewing, setViewing] = useState<Letter | null>(null);
  useEffect(() => { void api('/employee/offer-letters', {}, session).then((list: Letter[]) => {
    setLetters(list ?? []);
    // Opening this page counts as seeing every letter: clear them from the notification bell.
    if ((list ?? []).some(letter => !letter.employeeSeenAt)) void markOfferLettersSeen(session);
  }).catch(e => setError(e.message)).finally(() => setLoaded(true)); }, []);

  const download = (letter: Letter) => downloadFile(`/employee/offer-letters/${letter._id}/file`, letter.fileName);
  const get = async (letter: Letter) => { setBusyId(letter._id); setError(''); try { await download(letter); } catch (e) { setError(`Download failed: ${(e as Error).message}`); } finally { setBusyId(''); } };

  return <Shell title="Offer letter" session={session}>
    <PageHeader eyebrow="DOCUMENTS" title="Offer letter" subtitle="Offer letters shared with you by the office. View or download them as PDF." />
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <div className="card">
      {!loaded ? <Empty>Loading…</Empty> : letters.length ? <ul className="slip-list">{letters.map(letter => <li key={letter._id}>
        <div><strong>{letter.title}{!letter.employeeSeenAt && <span className="tag tag-good slip-new">New</span>}</strong><span className="muted">Shared {formatDateTime(letter.createdAt)} · {fileSize(letter.size)}</span></div>
        <div className="row-actions">
          {canViewInline() && <button className="small" onClick={() => setViewing(letter)}>View</button>}
          <button className="small primary" disabled={busyId === letter._id} onClick={() => void get(letter)}>{busyId === letter._id ? 'Downloading…' : 'Download PDF'}</button>
        </div>
      </li>)}</ul> : <Empty>No offer letter yet. When the office shares one, you’ll get a notification and it will appear here.</Empty>}
    </div>
    {viewing && <LetterPreview path={`/employee/offer-letters/${viewing._id}/file?inline=1`} letter={viewing} eyebrow="OFFER LETTER" onClose={() => setViewing(null)} onDownload={() => download(viewing)} />}
  </Shell>;
}
