import { useEffect, useState } from 'react';

type Session = { accessToken: string; refreshToken: string; role: 'ADMIN' | 'EMPLOYEE'; employeeId?: string };
const API = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api';

export default function EmployeeLeavePage({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`${API}/employee/leaves`, { headers: { authorization: `Bearer ${session.accessToken}` } })
      .then(async response => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Unable to load leave records'); return body; })
      .then(records => { if (active) setLeaves(records); })
      .catch(cause => { if (active) setError((cause as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session.accessToken]);

  return <div className="app"><header><span className="brand">AE GLOBAL <span>ATTENDANCE</span></span><div className="top"><button onClick={() => { window.location.hash = 'dashboard'; }}>Back</button><span>My leave</span><button onClick={onLogout}>Sign out</button></div></header><nav><a href="#dashboard">Dashboard</a><a href="#employee-history">Attendance history</a><a href="#employee-leaves">My leave</a></nav><main className="content"><section className="hero"><div><p className="eyebrow">MY LEAVE</p><h1>Leave history</h1><p className="muted">View your leave requests and their current status.</p></div><span className="pill">EMPLOYEE</span></section><div className="card attendance-history-page">{error && <p className="error">{error}</p>}{loading ? <p className="muted">Loading leave records…</p> : <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Leave type</th><th>Dates</th><th>Days</th><th>Status</th><th>Reason</th></tr></thead><tbody>{leaves.length ? leaves.map(leave => <tr key={leave._id}><td>{leave.leaveType}</td><td>{leave.startDate} to {leave.endDate}</td><td>{leave.days}</td><td>{leave.status}</td><td>{leave.reason || '--'}</td></tr>) : <tr><td colSpan={5}>No leave records found.</td></tr>}</tbody></table></div>}</div></main></div>;
}
