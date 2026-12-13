import React, { useEffect, useState } from 'react';
import { api, type Session } from '../session';
import { formatDateTime } from '../dates';
import { getBestLocation, type Point } from '../geo';
import { confirmDialog, Notice, PageHeader, Shell } from '../Shell';

const RADIUS_PRESETS = [50, 100, 200, 500, 1000];

export default function AdminOffice({ session }: { session: Session }) {
  const [office, setOffice] = useState<any>(null);
  const [form, setForm] = useState({ name: '', locationLabel: '', radiusMeters: 100, maxGpsAccuracyMeters: 100, laptopMaxGpsAccuracyMeters: 500, networkIps: '' });
  const [myIp, setMyIp] = useState('');
  const [point, setPoint] = useState<Point | null>(null);
  const [loading, setLoading] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    const offices = await api('/admin/offices', {}, session);
    const active = offices.find((item: any) => item.status === 'ACTIVE') ?? null;
    setOffice(active);
    if (active) setForm({ name: active.name, locationLabel: active.locationLabel, radiusMeters: active.radiusMeters, maxGpsAccuracyMeters: active.maxGpsAccuracyMeters ?? 100, laptopMaxGpsAccuracyMeters: active.laptopMaxGpsAccuracyMeters ?? 500, networkIps: (active.networkIps ?? []).join(', ') });
  };
  useEffect(() => { void load().catch(e => setError(e.message)).finally(() => setLoading(false)); }, []);
  useEffect(() => { void api('/admin/network/my-ip', {}, session).then(result => setMyIp(result.ip ?? '')).catch(() => undefined); }, []);
  const ipList = (text: string) => text.split(/[\s,]+/).map(value => value.trim()).filter(Boolean);
  const addMyIp = () => { if (myIp && !ipList(form.networkIps).includes(myIp)) setForm({ ...form, networkIps: [...ipList(form.networkIps), myIp].join(', ') }); };

  const capture = async () => {
    setCapturing(true); setError(''); setMessage('');
    try { const reading = await getBestLocation({ preciseMeters: 15, acceptableMeters: 15, maxWaitMs: 20_000, useReadyFix: false }); setPoint(reading); }
    catch (e) { setError((e as Error).message); } finally { setCapturing(false); }
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError(''); setMessage('');
    const latitude = point?.latitude ?? office?.latitude;
    const longitude = point?.longitude ?? office?.longitude;
    if (latitude === undefined || longitude === undefined) return setError('Capture the office location first: stand inside the office and tap “Use my current location”.');
    if (point && point.accuracy > 50 && !await confirmDialog({ title: 'Save a weak GPS reading?', message: `This reading is only accurate to ±${Math.round(point.accuracy)} m, so the office position may be off. Capturing again near a window usually gives a better reading.`, confirmLabel: 'Save anyway', cancelLabel: 'Capture again' })) return;
    setSaving(true);
    try {
      const body = JSON.stringify({ name: form.name.trim(), locationLabel: form.locationLabel.trim(), latitude, longitude, radiusMeters: Math.round(Number(form.radiusMeters)), maxGpsAccuracyMeters: Number(form.maxGpsAccuracyMeters), laptopMaxGpsAccuracyMeters: Number(form.laptopMaxGpsAccuracyMeters), networkIps: ipList(form.networkIps), status: 'ACTIVE' });
      const saved = office ? await api(`/admin/offices/${office._id}`, { method: 'PATCH', body }, session) : await api('/admin/offices', { method: 'POST', body }, session);
      setOffice(saved); setPoint(null);
      setMessage('Office location saved. Attendance punches are now checked against these settings.');
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  const latitude = point?.latitude ?? office?.latitude;
  const longitude = point?.longitude ?? office?.longitude;
  return <Shell title="Office location" session={session}>
    <PageHeader eyebrow="OFFICE SETUP" title="Office location" subtitle="Employees can only punch in or out within this area." />
    <Notice kind="success" onClose={() => setMessage('')}>{message}</Notice>
    <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
    <form className="card" onSubmit={save}>
      <div className="metric-grid">
        <div><span>Latitude</span><strong>{latitude !== undefined ? Number(latitude).toFixed(6) : '--'}</strong></div>
        <div><span>Longitude</span><strong>{longitude !== undefined ? Number(longitude).toFixed(6) : '--'}</strong></div>
        <div><span>{point ? 'New reading accuracy' : 'Last updated'}</span><strong>{point ? `±${Math.round(point.accuracy)} m` : office ? formatDateTime(office.updatedAt) : '--'}</strong></div>
      </div>
      {point && <Notice kind={point.accuracy > 50 ? 'warning' : 'info'}>New location captured. Press “Save office settings” to apply it.</Notice>}
      {loading ? <p className="muted">Loading…</p> : !office && !point && <Notice kind="warning">No office location is set, so nobody can punch in yet. Stand inside the office and capture the location.</Notice>}
      <button type="button" onClick={() => void capture()} disabled={capturing}>{capturing ? 'Getting GPS fix…' : 'Use my current location'}</button>
      <div className="form-grid">
        <label>Office name<input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Head office" required minLength={2} /></label>
        <label>Floor / label<input value={form.locationLabel} onChange={event => setForm({ ...form, locationLabel: event.target.value })} placeholder="1st Floor" required /></label>
        <label>Allowed radius (metres)<input type="number" min={20} max={5000} step={1} value={form.radiusMeters} onChange={event => setForm({ ...form, radiusMeters: Number(event.target.value) })} required />
          <span className="preset-row">{RADIUS_PRESETS.map(value => <button type="button" key={value} className={`small${Number(form.radiusMeters) === value ? ' primary' : ''}`} onClick={() => setForm({ ...form, radiusMeters: value })}>{value >= 1000 ? `${value / 1000} km` : `${value} m`}</button>)}</span>
        </label>
        <label>Maximum GPS error — phones (metres)<input type="number" min={10} max={1000} step={1} value={form.maxGpsAccuracyMeters} onChange={event => setForm({ ...form, maxGpsAccuracyMeters: Number(event.target.value) })} required /></label>
        <label>Maximum location error — laptops (metres)<input type="number" min={10} max={5000} step={1} value={form.laptopMaxGpsAccuracyMeters} onChange={event => setForm({ ...form, laptopMaxGpsAccuracyMeters: Number(event.target.value) })} required /></label>
        <p className="hint span-all">A punch is accepted when the phone is within the radius (plus its GPS error) and its GPS error is no more than the maximum above. A larger radius makes punching easier indoors and in nearby parking or lobby areas; 100 m suits a single building, 200–500 m a campus. Laptops have no GPS chip, so their location (from Windows) is rougher; they get their own, looser limit, but the radius itself is never stretched by more than the phone limit. Changes apply to the next punch.</p>
        <label className="span-all">Office internet address(es) — optional
          <input value={form.networkIps} onChange={event => setForm({ ...form, networkIps: event.target.value })} placeholder="e.g. 203.0.113.7, 198.51.100.20" inputMode="text" autoCapitalize="none" spellCheck={false} />
          {myIp && <span className="preset-row"><span className="muted">This device is on {myIp}</span><button type="button" className="small" onClick={addMyIp} disabled={ipList(form.networkIps).includes(myIp)}>{ipList(form.networkIps).includes(myIp) ? 'Added' : 'Add this address'}</button></span>}
        </label>
        <p className="hint span-all">Location can be faked on a phone. When the office Wi-Fi address is set here, a punch sent from any other connection (for example mobile data) is still recorded, but marked “Check location” on the Attendance page for you to review. Add it with “Add this address” from a phone and from a laptop on the office Wi-Fi (one may use the older IPv4 address and the other IPv6). If the office internet provider changes the address, punches will be marked until you add the new one. Punches are also marked when they repeat an earlier day's exact GPS point or jump an impossible distance, and refused when an Android phone reports a fake GPS app.</p>
        <div className="form-actions span-all"><button className="primary" type="submit" disabled={saving || loading}>{saving ? 'Saving…' : 'Save office settings'}</button></div>
      </div>
    </form>
  </Shell>;
}
