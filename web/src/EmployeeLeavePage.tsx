import { useEffect, useState } from 'react';

type Session = { accessToken: string; refreshToken: string; role: 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE'; employeeId?: string };
const API = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, '') || (typeof window !== 'undefined' ? `${window.location.protocol === 'https:' ? 'https:' : 'http:'}//${window.location.hostname}:5000/api` : 'http://localhost:5000/api');
type LeaveForm = { leaveType: string; startDate: string; endDate: string; reason: string };

export default function EmployeeLeavePage({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<LeaveForm>({ leaveType: 'CASUAL', startDate: new Date().toISOString().slice(0, 10), endDate: new Date().toISOString().slice(0, 10), reason: '' });

  const loadLeaves = async () => {
    const response = await fetch(`${API}/employee/leaves`, { headers: { authorization: `Bearer ${session.accessToken}` } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Unable to load leave records');
    setLeaves(body);
  };

  useEffect(() => {
    let active = true;
    loadLeaves().catch(cause => { if (active) setError((cause as Error).message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session.accessToken]);

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage(''); setSubmitting(true);
    try {
      const response = await fetch(`${API}/employee/leaves`, { method: 'POST', headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify(form) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Unable to submit leave request');
      setMessage('Leave request submitted. It is waiting for admin approval.');
      setForm(current => ({ ...current, reason: '' }));
      await loadLeaves();
    } catch (cause) { setError((cause as Error).message); } finally { setSubmitting(false); }
  };

  return <div className="app"><header><span className="brand">AE GLOBAL <span>ATTENDANCE</span></span><div className="top"><button onClick={() => { window.location.hash = 'dashboard'; }}>Back</button><span>My leave</span><button onClick={onLogout}>Sign out</button></div></header><nav><a href="#dashboard">Dashboard</a><a href="#employee-history">Attendance history</a><a href="#employee-leaves">My leave</a></nav><main className="content"><section className="hero"><div><p className="eyebrow">MY LEAVE</p><h1>Leave requests</h1><p className="muted">Submit your request and track admin approval here.</p></div><span className="pill">EMPLOYEE</span></section><div className="card"><h2>Request leave</h2><form className="employee-form" onSubmit={submitRequest}><label>Leave type<select value={form.leaveType} onChange={event => setForm({ ...form, leaveType: event.target.value })}><option value="CASUAL">Casual</option><option value="SICK">Sick</option><option value="EARNED">Earned</option><option value="UNPAID">Unpaid</option><option value="OTHER">Other</option></select></label><label>From date<input type="date" value={form.startDate} onChange={event => setForm({ ...form, startDate: event.target.value })} required /></label><label>To date<input type="date" value={form.endDate} onChange={event => setForm({ ...form, endDate: event.target.value })} required /></label><label>Reason<textarea value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} maxLength={500} rows={3} placeholder="Optional reason" /></label><button className="primary" type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit request'}</button></form>{message && <p className="notice">{message}</p>}{error && <p className="error">{error}</p>}</div><div className="card attendance-history-page"><h2>My request history</h2>{loading ? <p className="muted">Loading leave records…</p> : <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Leave type</th><th>Dates</th><th>Days</th><th>Status</th><th>Reason</th></tr></thead><tbody>{leaves.length ? leaves.map(leave => <tr key={leave._id}><td>{leave.leaveType}</td><td>{leave.startDate} to {leave.endDate}</td><td>{leave.days}</td><td>{leave.status}</td><td>{leave.reason || '--'}</td></tr>) : <tr><td colSpan={5}>No leave records found.</td></tr>}</tbody></table></div>}</div></main></div>;
}
