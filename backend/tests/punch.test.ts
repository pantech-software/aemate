import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import mongoose from 'mongoose';
import app from '../src/server.js';
import { signAccessToken } from '../src/security.js';
import { businessDate } from '../src/time.js';
import { call, startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

// Exercises the real punch endpoints with the Mongo models stubbed out.
const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const Office = mongoose.model('Office');
const Attendance = mongoose.model('Attendance');
const AttendanceEvent = mongoose.model('AttendanceEvent');
const LocationEvent = mongoose.model('LocationEvent');
const AuditLog = mongoose.model('AuditLog');

const EMP_ID = '65a000000000000000000003';
const OFFICE = { _id: '65b000000000000000000001', name: 'Head office', locationLabel: '1st Floor', latitude: 22.5, longitude: 88.3, radiusMeters: 20, maxGpsAccuracyMeters: 100, status: 'ACTIVE' };
const AT_OFFICE = { latitude: 22.5, longitude: 88.3, accuracy: 15 };
const FAR_AWAY = { latitude: 22.51, longitude: 88.3, accuracy: 15 }; // ~1.1 km north

let server: TestServer;
let nextIp = 1;
let ip = '';
const token = () => signAccessToken({ sub: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE', employeeId: 'AE100', tv: 0 });
const post = (path: string, body: unknown) => call(server.url, path, { body, token: token(), ip });
const doc = (value: any) => ({ ...value, toObject: () => value });

beforeAll(async () => { server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.19.0.${nextIp++}`;
  vi.spyOn(User, 'findById').mockImplementation((() => query({ _id: EMP_ID, loginId: 'AE100', role: 'EMPLOYEE', employeeId: 'AE100', status: 'ACTIVE', tokenVersion: 0, mustChangePassword: false })) as any);
  vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE100', name: 'Test Employee', status: 'ACTIVE' })) as any);
  vi.spyOn(Office, 'findOne').mockImplementation((() => query(OFFICE)) as any);
  vi.spyOn(AttendanceEvent, 'create').mockResolvedValue({ id: 'event-1' } as any);
  vi.spyOn(LocationEvent, 'create').mockResolvedValue({} as any);
  vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
  // Defaults: no earlier location readings, no attendance record (tests override these).
  vi.spyOn(LocationEvent, 'find').mockImplementation((() => query([])) as any);
  vi.spyOn(Attendance, 'findOne').mockImplementation((() => query(null)) as any);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('punch in', () => {
  it('records a punch inside the office radius using the business-timezone date and a conditional write', async () => {
    const update = vi.spyOn(Attendance, 'findOneAndUpdate').mockResolvedValue(doc({ employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date() } }) as any);
    const result = await post('/api/attendance/punch-in', AT_OFFICE);
    expect(result.status).toBe(201);
    expect(update).toHaveBeenCalledWith({ employeeId: 'AE100', date: businessDate(), punchIn: { $exists: false } }, expect.anything(), expect.objectContaining({ upsert: true }));
  });

  it('rejects a punch outside the radius with the distance in the response', async () => {
    const update = vi.spyOn(Attendance, 'findOneAndUpdate');
    const result = await post('/api/attendance/punch-in', FAR_AWAY);
    expect(result.status).toBe(422);
    expect(result.body.code).toBe('OUTSIDE_ALLOWED_RADIUS');
    expect(result.body.location.distanceMeters).toBeGreaterThan(1000);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a reading whose GPS accuracy is too poor', async () => {
    const result = await post('/api/attendance/punch-in', { ...AT_OFFICE, accuracy: 500 });
    expect(result.status).toBe(422);
    expect(result.body.code).toBe('GPS_ACCURACY_TOO_LOW');
  });

  it('accepts a rougher laptop reading within the laptop limit', async () => {
    vi.spyOn(Attendance, 'findOneAndUpdate').mockResolvedValue(doc({ employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date() } }) as any);
    const laptop = { latitude: 22.5005, longitude: 88.3, accuracy: 300, device: 'desktop' }; // ~55 m away, ±300 m
    expect((await post('/api/attendance/punch-in', laptop)).status).toBe(201);
    // The same reading from a phone is rejected by the stricter phone limit.
    expect((await post('/api/attendance/punch-in', { ...laptop, device: 'mobile' })).body.code).toBe('GPS_ACCURACY_TOO_LOW');
  });

  it('does not let a rough laptop reading stretch the radius beyond the phone limit', async () => {
    const update = vi.spyOn(Attendance, 'findOneAndUpdate');
    const result = await post('/api/attendance/punch-in', { latitude: 22.5027, longitude: 88.3, accuracy: 400, device: 'desktop' }); // ~300 m away
    expect(result.status).toBe(422);
    expect(result.body.code).toBe('OUTSIDE_ALLOWED_RADIUS');
    expect(update).not.toHaveBeenCalled();
  });

  it('returns 409 instead of overwriting when the employee already punched in (double tap)', async () => {
    vi.spyOn(Attendance, 'findOneAndUpdate').mockRejectedValue(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query(null)) as any);
    const result = await post('/api/attendance/punch-in', AT_OFFICE);
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('ALREADY_PUNCHED_IN');
  });
});

describe('punch out', () => {
  it('refuses to punch out without a punch in today', async () => {
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query(null)) as any);
    const result = await post('/api/attendance/punch-out', AT_OFFICE);
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('NOT_PUNCHED_IN');
  });

  it('records working minutes on punch out', async () => {
    const punchedInAt = new Date(Date.now() - 90 * 60000);
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query({ _id: 'att-1', employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: punchedInAt } })) as any);
    const update = vi.spyOn(Attendance, 'findOneAndUpdate').mockResolvedValue(doc({ employeeId: 'AE100' }) as any);
    const result = await post('/api/attendance/punch-out', AT_OFFICE);
    expect(result.status).toBe(201);
    const [filter, change] = update.mock.calls[0] as any[];
    expect(filter).toEqual({ _id: 'att-1', punchOut: null });
    expect(change.$set.totalWorkingMinutes).toBeGreaterThanOrEqual(89);
  });
});

describe('removed endpoints', () => {
  it('no longer exposes the unrestricted (no geofence) punch endpoint', async () => {
    expect((await post('/api/attendance/unrestricted/PUNCH_IN', FAR_AWAY)).status).toBe(404);
  });
});

describe('employee month view', () => {
  it('lists every past day of the month, including absent days, without correction details', async () => {
    const month = businessDate().slice(0, 7);
    const firstDay = `${month}-01`;
    vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE100', name: 'Test Employee', status: 'ACTIVE', joiningDate: new Date('2020-01-01T00:00:00Z') })) as any);
    vi.spyOn(Attendance, 'find').mockImplementation((() => query([{ employeeId: 'AE100', date: firstDay, status: 'PRESENT', manuallyAdjusted: true, punchIn: { timestamp: new Date(`${firstDay}T04:00:00Z`), manuallyAdjusted: true, adjustedBy: 'admin' } }])) as any);
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query({ date: '2026-01-05' })) as any);
    vi.spyOn(mongoose.model('Leave'), 'find').mockImplementation((() => query([])) as any);
    vi.spyOn(mongoose.model('Holiday'), 'find').mockImplementation((() => query([])) as any);
    vi.spyOn(mongoose.model('PaidLeaveAdjustment'), 'find').mockImplementation((() => query([])) as any);
    const result = await call(server.url, `/api/employee/attendance/month?month=${month}`, { token: token(), ip });
    expect(result.status).toBe(200);
    // Days up to yesterday always appear; today appears only once it has a punch (or is a day off).
    const days = Number(businessDate().slice(8, 10));
    expect(result.body.rows.length).toBeGreaterThanOrEqual(days - 1);
    expect(result.body.rows.length).toBeLessThanOrEqual(days);
    const todayRow = result.body.rows.find((row: any) => row.date === businessDate());
    expect(todayRow?.status).not.toBe('ABSENT');
    const statuses = result.body.rows.map((row: any) => row.status);
    if (result.body.rows.length > 2) expect(statuses).toContain('ABSENT');
    const first = result.body.rows.find((row: any) => row.date === firstDay);
    expect(first.punchIn.adjustedBy).toBeUndefined();
    expect(first.punchIn.manuallyAdjusted).toBeUndefined();
    expect(result.body.firstMonth).toBe('2020-01');
  });
});


describe('a saved punch is always reported as saved', () => {
  it('still answers 201 when the history/audit writes after the save fail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(Attendance, 'findOneAndUpdate').mockResolvedValue(doc({ employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date() } }) as any);
    vi.spyOn(AttendanceEvent, 'create').mockRejectedValue(new Error('write conflict'));
    vi.spyOn(AuditLog, 'create').mockRejectedValue(new Error('timeout'));
    const result = await post('/api/attendance/punch-in', AT_OFFICE);
    expect(result.status).toBe(201);
    expect(result.body.punchIn).toBeTruthy();
  });

  it('a repeated punch-in carries the punch already saved, so the app can show it', async () => {
    const saved = { employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date('2026-12-14T04:20:00Z') } };
    vi.spyOn(Attendance, 'findOneAndUpdate').mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 }));
    vi.spyOn(Attendance, 'findOne').mockImplementation(((filter: any) => query(filter.date === businessDate() ? saved : null)) as any);
    const result = await post('/api/attendance/punch-in', AT_OFFICE);
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('ALREADY_PUNCHED_IN');
    expect(result.body.attendance?.punchIn?.timestamp).toBe('2026-12-14T04:20:00.000Z');
  });
});

describe('a quick second tap', () => {
  it('does not punch out straight after punching in', async () => {
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query({ _id: 'att-1', employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date(Date.now() - 20_000) } })) as any);
    const update = vi.spyOn(Attendance, 'findOneAndUpdate');
    const result = await post('/api/attendance/punch-out', AT_OFFICE);
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('PUNCH_OUT_TOO_SOON');
    expect(result.body.attendance.punchIn).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it('allows a punch-out once the short window has passed', async () => {
    vi.spyOn(Attendance, 'findOne').mockImplementation((() => query({ _id: 'att-1', employeeId: 'AE100', date: businessDate(), punchIn: { timestamp: new Date(Date.now() - 3 * 60_000) } })) as any);
    vi.spyOn(Attendance, 'findOneAndUpdate').mockResolvedValue(doc({ employeeId: 'AE100' }) as any);
    expect((await post('/api/attendance/punch-out', AT_OFFICE)).status).toBe(201);
  });
});

describe('faked locations', () => {
  it('refuses a position the phone reports as coming from a fake GPS app, and saves nothing', async () => {
    const update = vi.spyOn(Attendance, 'findOneAndUpdate');
    const result = await post('/api/attendance/punch-in', { ...AT_OFFICE, mocked: true });
    expect(result.status).toBe(422);
    expect(result.body.code).toBe('MOCK_LOCATION_DETECTED');
    expect(update).not.toHaveBeenCalled();
  });

  it('saves the punch but marks replayed coordinates for an admin, without showing the mark to the employee', async () => {
    vi.spyOn(LocationEvent, 'find').mockImplementation((() => query([{ ...AT_OFFICE, timestamp: new Date(Date.now() - 24 * 60 * 60_000) }])) as any);
    const update = vi.spyOn(Attendance, 'findOneAndUpdate').mockImplementation((async (_filter: any, change: any) => doc({ employeeId: 'AE100', date: businessDate(), punchIn: change.$set.punchIn })) as any);
    const result = await post('/api/attendance/punch-in', AT_OFFICE);
    expect(result.status).toBe(201);
    expect((update.mock.calls[0] as any[])[1].$set.punchIn.integrityFlags).toEqual(['REUSED_COORDINATES']);
    expect(result.body.punchIn.integrityFlags).toBeUndefined();
  });
});
