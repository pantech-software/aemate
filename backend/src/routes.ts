// @ts-nocheck
import { Router, type Request } from 'express';
import { z } from 'zod';
import { employeeCreateSchema, employeeIdSchema, loginSchema, employeeLoginSchema, changePasswordSchema, coordinatesSchema, officeSchema, leaveSchema, employeeLeaveRequestSchema, holidaySchema, holidayPatchSchema, announcementCreateSchema, announcementPatchSchema, eodReportSchema } from './shared.js';
import { Announcement, Attendance, AttendanceEvent, AuditLog, Employee, EmployeeSalaryStructure, Holiday, Leave, LocationEvent, Notification, OfferLetter, Office, PaidLeaveAdjustment, PayrollRecord, PushDevice, User, EodReport } from './models.js';
import offerLetterRoutes from './offerLetters.js';
import { notifySalarySlipPublished, pushReach, sendDueAnnouncementPushes, webPushPublicKey } from './services/push.js';
import { audit, auditInBackground, requireAdmin, requireAuth, requireEmployee, requireSuperAdmin } from './middleware.js';
import { rememberedEmployee } from './employeeCache.js';
import { hashPassword, issueTokens, passwordNeedsRehash, passwordProblem, verifyPassword, verifyRefreshToken } from './security.js';
import { businessDate } from './time.js';
import { assessLocation, normalizeIp } from './services/locationIntegrity.js';
import { env } from './config/env.js';
import { verifyGeofence } from './services/geolocation.js';
import { breakupFields, calculatePayroll, EARNINGS_SPLIT, presentDaysAfterLop, splitGross } from './services/payroll.js';
import { salarySlipPdf } from './services/salarySlip.js';
import { buildMonthlyAttendance, monthBounds, monthlyCsv, nextMonth, openingFor, punchInStatus } from './services/monthlyAttendance.js';
import { loadPaidLeaveLedger, loadPaidLeaveLedgerFor, loadPaidLeaveOpening, paidLeaveStartMonth, payrollPeriodFilter } from './services/paidLeave.js';
import { buildAttendanceCorrection } from './services/attendanceCorrection.js';

const router = Router();
// Leave length in days, not counting Sundays (the weekly off).
const leaveDays = (start: string, end: string) => { let days = 0; for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) if (new Date(t).getUTCDay() !== 0) days++; return days; };
const periodsBetween = (start: string, end: string) => { const out: string[] = []; let [y, m] = start.slice(0, 7).split('-').map(Number); const [ey, em] = end.slice(0, 7).split('-').map(Number); while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } return out; };
// Approved leave changes after payroll was generated send that payroll back for review.
async function flagPayrollForLeave(employeeId: string, ranges: Array<{ startDate: string; endDate: string }>) {
  const periods = Array.from(new Set(ranges.flatMap(range => periodsBetween(range.startDate, range.endDate))));
  if (!periods.length) return;
  await PayrollRecord.updateMany({ employeeId, ...payrollPeriodFilter(periods), status: { $in: ['GENERATED', 'APPROVED', 'PUBLISHED'] } }, { $set: { status: 'GENERATED', reviewRequired: true, reviewReason: 'Leave was changed after payroll generation' }, $unset: { approvedAt: '', publishedAt: '', approvedBy: '', publishedBy: '' } });
}
const paramId = (value: unknown) => String(Array.isArray(value) ? value[0] : value ?? '').trim().toUpperCase();
// Employees on the payroll at any point in a month: active, or disabled after the month began.
const employeesForMonth = (start: string, extra: any = {}) => ({ ...extra, $or: [{ status: 'ACTIVE' }, { status: 'DISABLED', leavingDate: { $gte: new Date(`${start}T00:00:00Z`) } }] });
router.get('/employee/leaves', requireAuth, requireEmployee, async (req, res, next) => { try { const leaves = await Leave.find({ employeeId: req.auth!.employeeId }).sort({ startDate: -1, createdAt: -1 }).lean(); res.json(leaves); } catch (e) { next(e); } });
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/**
 * Paid leave days an employee can still choose to use for leave starting in `month`: the balance left after
 * approved leave, less days already claimed by pending requests, and never more than any later month can
 * spare (the balance carries forward, so using a day now takes it from later months too).
 * Null before the paid leave policy starts (no limit then).
 */
async function paidLeaveAvailable(employee: any, month: string, excludeLeaveId?: string) {
  if (month < paidLeaveStartMonth()) return null;
  const [claims, ledgerToMonth] = await Promise.all([
    Leave.find({ employeeId: employee.employeeId, status: { $in: ['PENDING', 'APPROVED'] }, leaveType: { $ne: 'UNPAID' }, usePaidLeave: { $ne: false }, ...(excludeLeaveId ? { _id: { $ne: excludeLeaveId } } : {}) }).select('startDate endDate status days usePaidLeave').lean(),
    loadPaidLeaveLedger([employee], month)
  ]);
  const lastMonth = claims.reduce((last: string, leave: any) => leave.endDate.slice(0, 7) > last ? leave.endDate.slice(0, 7) : last, month);
  const ledger = lastMonth === month ? ledgerToMonth : await loadPaidLeaveLedger([employee], lastMonth);
  const closing = (m: string) => ledger.get(m)?.get(employee.employeeId)?.closing;
  // Pending paid requests hold back the days they will use, earliest first: never more than was left when they start.
  const reservedBy = new Map<string, number>();
  let reserved = 0;
  for (const leave of claims.filter((leave: any) => leave.status === 'PENDING' && leave.usePaidLeave === true).sort((a: any, b: any) => a.startDate.localeCompare(b.startDate))) {
    const start = leave.startDate.slice(0, 7);
    const take = Math.min(leave.days, Math.max(0, (closing(start) ?? 0) - reserved));
    reserved += take; reservedBy.set(start, (reservedBy.get(start) ?? 0) + take);
  }
  let available = Infinity;
  for (let m = month; m <= lastMonth; m = nextMonth(m)) {
    const value = closing(m);
    if (value === undefined) continue;
    const held = [...reservedBy].filter(([start]) => start <= m).reduce((sum, [, days]) => sum + days, 0);
    available = Math.min(available, value - held);
  }
  return available === Infinity ? null : Math.max(0, available);
}
const noPaidLeaveLeft = (month: string, who = 'You have') => `${who} no paid leave left for ${monthName(month)}. Submit it without paid leave; the days will be LOP.`;
router.get('/employee/leaves/balance', requireAuth, requireEmployee, async (req, res, next) => { try {
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).default(businessDate().slice(0, 7)).parse(req.query.month || undefined);
  const employee = await ownEmployee(req);
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const [[row], available] = await Promise.all([paidLeaveRows([employee], month), paidLeaveAvailable(employee, month)]);
  res.json({ month, policyStartMonth: paidLeaveStartMonth(), ...row, available });
} catch (e) { next(e); } });
router.post('/employee/leaves', requireAuth, requireEmployee, async (req, res, next) => { try { const input = parse(employeeLeaveRequestSchema, req.body); const employeeId = req.auth!.employeeId!; const employee = await Employee.findOne({ employeeId, status: 'ACTIVE' }).lean(); if (!employee) return res.status(404).json({ error: 'Active employee not found' }); const overlap = await Leave.exists({ employeeId: employee.employeeId, status: { $in: ['PENDING', 'APPROVED'] }, startDate: { $lte: input.endDate }, endDate: { $gte: input.startDate } }); if (overlap) return res.status(409).json({ error: 'There is already a pending or approved leave covering some of these dates.' }); const usePaidLeave = input.leaveType !== 'UNPAID' && input.usePaidLeave === true; if (usePaidLeave && await paidLeaveAvailable(employee, input.startDate.slice(0, 7)) === 0) return res.status(409).json({ error: noPaidLeaveLeft(input.startDate.slice(0, 7)) }); const days = leaveDays(input.startDate, input.endDate); const leave = await Leave.create({ ...input, usePaidLeave, employeeId, employeeName: employee.name, status: 'PENDING', days }); await audit(req, 'LEAVE_REQUESTED', employeeId, { leaveId: leave.id, status: 'PENDING', usePaidLeave }); res.status(201).json(leave); } catch (e) { next(e); } });
router.delete('/employee/leaves/:leaveId', requireAuth, requireEmployee, async (req, res, next) => { try { const leave = await Leave.findOneAndDelete({ _id: req.params.leaveId, employeeId: req.auth!.employeeId, status: 'PENDING' }).lean(); if (!leave) return res.status(404).json({ error: 'Only your own pending leave requests can be cancelled.' }); await audit(req, 'LEAVE_CANCELLED', leave.employeeId, { leaveId: String(leave._id) }); res.json({ ok: true }); } catch (e) { next(e); } });
// The signed-in employee's own record, remembered briefly (read-only pages only; changes read the database).
const ownEmployee = async (req: Request, activeOnly = false) => {
  const employee: any = await rememberedEmployee(req.auth!.employeeId!, () => Employee.findOne({ employeeId: req.auth!.employeeId }).lean());
  return employee && (!activeOnly || employee.status === 'ACTIVE') ? employee : null;
};
const parse = <T>(schema: z.ZodType<T>, data: unknown) => { const result = schema.safeParse(data); if (!result.success) { const issue = result.error.issues[0]; throw Object.assign(new Error(issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Some of the information provided is invalid.'), { status: 400, details: result.error.flatten() }); } const value: any = result.data; if (value?.startDate && value?.endDate && value.endDate < value.startDate) throw Object.assign(new Error('End date must be on or after start date'), { status: 400 }); if (value?.publishAt && value?.expiresAt && value.expiresAt <= value.publishAt) throw Object.assign(new Error('Expiry must be after publication'), { status: 400 }); return result.data; };
const validateTargets = async (officeIds: string[] = [], departments: string[] = []) => {
  const offices = officeIds.length ? await Office.find({ _id: { $in: officeIds } }).select('_id').lean() : [];
  if (offices.length !== new Set(officeIds).size) throw Object.assign(new Error('One or more offices do not exist'), { status: 400 });
  if (departments.length) {
    const found = await Employee.distinct('department', { department: { $in: departments }, status: 'ACTIVE' });
    if (found.length !== new Set(departments).size) throw Object.assign(new Error('One or more departments do not exist'), { status: 400 });
  }
};
const employeeAudience = (employee: any, targetRoles: string[], officeIds: any[], departments: string[]) => targetRoles.includes('EMPLOYEE') && (!officeIds.length || officeIds.some(id => String(id) === String(employee.officeId))) && (!departments.length || departments.includes(employee.department));
const visibleAnnouncementQuery = (employee: any, now = new Date()) => ({ status: 'PUBLISHED', $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: now } }], $and: [{ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }] }, { $or: [{ targetRoles: 'EMPLOYEE' }, { targetRoles: { $size: 0 } }] }, { $or: [{ officeIds: { $size: 0 } }, ...(employee.officeId ? [{ officeIds: employee.officeId }] : [{ officeIds: { $size: 0 } }])] }, { $or: [{ departments: { $size: 0 } }, ...(employee.department ? [{ departments: employee.department }] : [{ departments: { $size: 0 } }])] }] });
async function ensureEmployeeNotifications(employee: any, visible?: any[]) { const announcements = visible ?? await Announcement.find(visibleAnnouncementQuery(employee)).select('_id title body').lean(); if (announcements.length) await Notification.bulkWrite(announcements.map(announcement => ({ updateOne: { filter: { employeeId: employee.employeeId, announcementId: announcement._id }, update: { $setOnInsert: { employeeId: employee.employeeId, type: 'ANNOUNCEMENT', announcementId: announcement._id, title: announcement.title, body: announcement.body } }, upsert: true } })), { ordered: false }); }
const validOfficeLocation = (office: any): office is { _id: any; name: string; locationLabel?: string; latitude: number; longitude: number; radiusMeters: number; maxGpsAccuracyMeters?: number } => office && Number.isFinite(office.latitude) && office.latitude >= -90 && office.latitude <= 90 && Number.isFinite(office.longitude) && office.longitude >= -180 && office.longitude <= 180 && Number.isFinite(office.radiusMeters) && office.radiusMeters > 0 && Number.isFinite(office.maxGpsAccuracyMeters ?? env.MAX_GPS_ACCURACY_METERS) && (office.maxGpsAccuracyMeters ?? env.MAX_GPS_ACCURACY_METERS) > 0;

// An employee's assigned office is used only while it is active; otherwise fall back to the active office.
async function resolveOffice(employee: any) {
  const assigned = employee?.officeId ? await Office.findOne({ _id: employee.officeId, status: 'ACTIVE' }).lean() : null;
  return assigned ?? await Office.findOne({ status: 'ACTIVE' }).sort({ updatedAt: -1 }).lean();
}
const caseInsensitive = { locale: 'en', strength: 2 } as const;
const sessionPayload = (user: any, extra: Record<string, unknown> = {}) => ({ ...issueTokens({ id: String(user._id ?? user.id), loginId: user.loginId, role: user.role, employeeId: user.employeeId, tokenVersion: user.tokenVersion }), role: user.role, loginId: user.loginId, ...(user.employeeId ? { employeeId: user.employeeId } : {}), mustChangePassword: false, ...extra });
// After a successful sign-in, move a hash made with older parameters to the current ones. Runs after the
// answer is sent, and only replaces the exact hash that was verified, so a password changed meanwhile is kept.
function upgradePasswordHashLater(user: any, password: string) {
  if (!passwordNeedsRehash(user.passwordHash)) return;
  void hashPassword(password)
    .then(passwordHash => User.updateOne({ _id: user._id ?? user.id, passwordHash: user.passwordHash }, { $set: { passwordHash } }))
    .catch(error => console.warn('Could not upgrade a password hash:', error?.message));
}
router.post('/auth/admin/login', async (req, res, next) => { try {
  const input = parse(z.object({ loginId: z.string().trim().min(1).max(80), password: z.string().min(1).max(200) }), req.body);
  const admin = await User.findOne({ loginId: input.loginId, role: { $in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }).collation(caseInsensitive);
  if (!admin || !(await verifyPassword(admin.passwordHash, input.password))) {
    void AuditLog.create({ actor: input.loginId, actorRole: 'UNKNOWN', action: 'ADMIN_LOGIN_FAILED', target: input.loginId, ip: req.ip, userAgent: req.get('user-agent') }).catch(() => undefined);
    return res.status(401).json({ error: 'Incorrect admin ID or password.' });
  }
  await User.updateOne({ _id: admin._id ?? admin.id }, { lastLoginAt: new Date() });
  void AuditLog.create({ actor: admin.loginId, actorRole: admin.role, action: 'ADMIN_LOGIN_SUCCESS', target: admin.loginId, ip: req.ip, userAgent: req.get('user-agent') }).catch(() => undefined);
  res.json(sessionPayload(admin));
  upgradePasswordHashLater(admin, input.password);
} catch (e) { next(e); } });
router.post('/auth/employee/login', async (req, res, next) => { try {
  const attempt = employeeLoginSchema.safeParse(req.body);
  if (!attempt.success) return res.status(400).json({ error: 'Enter your Employee ID (for example AE0101) and password. Admins: use the Admin tab.' });
  const input = attempt.data;
  const [employee, user] = await Promise.all([Employee.findOne({ employeeId: input.loginId }).lean(), User.findOne({ loginId: input.loginId, role: 'EMPLOYEE', status: 'ACTIVE' })]);
  if (!employee || !user || employee.status !== 'ACTIVE' || !(await verifyPassword(user.passwordHash, input.password))) return res.status(401).json({ error: 'Incorrect employee ID or password.' });
  await User.updateOne({ _id: user._id ?? user.id }, { lastLoginAt: new Date() });
  res.json(sessionPayload(user, { name: employee.name, faceVerificationStatus: employee.faceVerificationStatus }));
  upgradePasswordHashLater(user, input.password);
} catch (e) { next(e); } });
router.get('/auth/session', requireAuth, async (req, res, next) => { try {
  const [user, employee] = await Promise.all([
    User.findById(req.auth!.sub).select('loginId role employeeId mustChangePassword').lean(),
    req.auth!.employeeId ? ownEmployee(req) : null
  ]);
  if (!user) return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
  res.json({ role: user.role, loginId: user.loginId, employeeId: user.employeeId, mustChangePassword: false, name: employee?.name });
} catch (e) { next(e); } });
router.post('/auth/change-password', requireAuth, async (req, res, next) => { try {
  const input = parse(changePasswordSchema, req.body);
  const user = await User.findById(req.auth!.sub);
  if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) return res.status(400).json({ error: 'Your current password is incorrect.' });
  const problem = passwordProblem(input.newPassword, user.loginId);
  if (problem) return res.status(400).json({ error: problem });
  if (input.newPassword === input.currentPassword) return res.status(400).json({ error: 'Choose a password different from your current one.' });
  const tokenVersion = (user.tokenVersion ?? 0) + 1;
  // Bumping tokenVersion signs out every other device that holds an old token;
  // this device receives a fresh session in the response.
  await User.updateOne({ _id: user._id ?? user.id }, { $set: { passwordHash: await hashPassword(input.newPassword), mustChangePassword: false, passwordChangedAt: new Date() }, $inc: { tokenVersion: 1 } });
  await audit(req, 'PASSWORD_CHANGE', user.loginId);
  res.json({ ok: true, ...sessionPayload({ ...(user.toObject?.() ?? user), tokenVersion, mustChangePassword: false }) });
} catch (e) { next(e); } });
// Only an invalid/expired token, a revoked token, or an inactive account is a
// 401 (which makes the client sign out). Database or other server errors
// surface as 5xx so a temporary outage does not end valid sessions.
router.post('/auth/refresh', async (req, res, next) => {
  let claims;
  try { claims = verifyRefreshToken(z.string().min(1).parse(req.body?.refreshToken)); } catch { return res.status(401).json({ error: 'Invalid or expired refresh token' }); }
  try {
    const user = await User.findById(claims.sub).lean();
    if (!user || user.status !== 'ACTIVE') return res.status(401).json({ error: 'Account is not active' });
    if ((user.tokenVersion ?? 0) !== (claims.tv ?? 0)) return res.status(401).json({ error: 'Invalid or expired refresh token' });
    res.json(sessionPayload(user));
  } catch (e) { next(e); }
});

router.get('/admin/employees', requireAuth, requireAdmin, async (_req, res, next) => { try { res.json(await Employee.find().sort({ employeeId: 1 }).lean()); } catch (e) { next(e); } });
router.get('/admin/leaves', requireAuth, requireAdmin, async (req, res, next) => { try { const search = z.string().trim().max(120).optional().parse(req.query.search); const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().parse(req.query.status); const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(req.query.from); const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(req.query.to); const employeeFilter = search ? { $or: [{ employeeId: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, { name: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }] } : {}; const employees = await Employee.find(employeeFilter).select('employeeId name').lean(); const query: any = { ...(employees.length || !search ? {} : { employeeId: '__NO_MATCH__' }), ...(employees.length ? { employeeId: { $in: employees.map(employee => employee.employeeId) } } : {}), ...(status ? { status } : {}), ...((from || to) ? { startDate: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}) }; const names = new Map(employees.map(employee => [employee.employeeId, employee.name]));
  const named = (rows: any[]) => rows.map(leave => ({ ...leave, employeeName: names.get(leave.employeeId) || leave.employeeName }));
  // Pending requests: the soonest leave first, so the most urgent decision is on top. Others: newest first.
  const sort: any = status === 'PENDING' ? { startDate: 1, createdAt: 1 } : { startDate: -1, createdAt: -1 };
  if (req.query.page === undefined) return res.json(named(await Leave.find(query).sort(sort).lean()));
  // Paged: one page of rows, plus how many leaves of each status match the search (for the tab counts).
  const page = z.coerce.number().int().min(1).max(10000).parse(req.query.page);
  const limit = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.limit);
  const { status: _status, ...unfiltered } = query;
  const [rows, total, grouped] = await Promise.all([
    Leave.find(query).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    Leave.countDocuments(query),
    Leave.aggregate([{ $match: unfiltered }, { $group: { _id: '$status', count: { $sum: 1 } } }])
  ]);
  const counts: Record<string, number> = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const group of grouped) counts[group._id] = group.count;
  res.json({ rows: named(rows), total, page, pages: Math.max(1, Math.ceil(total / limit)), counts });
} catch (e) { next(e); } });
// Paid leave balances for a month: opening (carried forward + this month's 1 day), paid and unpaid (LOP)
// leave days in the month, including approved leave booked for later in the month, and the closing balance.
const monthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must use YYYY-MM');
const paidLeaveRows = async (employees: any[], month: string) => {
  const { end } = monthBounds(month);
  const [ledger, pending] = await Promise.all([
    loadPaidLeaveLedger(employees, month),
    Leave.find({ employeeId: { $in: employees.map(employee => employee.employeeId) }, status: 'PENDING', usePaidLeave: true, startDate: { $lte: end } }).select('employeeId days').lean()
  ]);
  const months = ledger.get(month);
  const pendingPaid = (employeeId: string) => pending.filter(leave => leave.employeeId === employeeId).reduce((sum, leave) => sum + leave.days, 0);
  return employees.map(employee => {
    const value = months?.get(employee.employeeId);
    return { employeeId: employee.employeeId, name: employee.name, ...(value ?? { opening: null, paid: null, unpaid: null, closing: null }), pendingPaid: pendingPaid(employee.employeeId), available: value ? Math.max(0, value.closing - pendingPaid(employee.employeeId)) : null };
  });
};
// Admin corrections to one employee's paid leave balance.
const balanceEmployee = (employeeId: string) => Employee.findOne({ employeeId }).select('employeeId name department joiningDate leavingDate officeId').lean();
router.get('/admin/leaves/balances/:employeeId/adjustments', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = paramId(req.params.employeeId);
  res.json(await PaidLeaveAdjustment.find({ employeeId }).sort({ month: -1, createdAt: -1 }).lean());
} catch (e) { next(e); } });
router.post('/admin/leaves/balances/:employeeId/adjustments', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = paramId(req.params.employeeId);
  const input = z.object({
    month: monthParam,
    days: z.number().finite().refine(value => value !== 0 && Math.abs(value) <= 60 && Number.isInteger(value * 2), 'Days must be a whole or half day, between -60 and 60, and not 0'),
    reason: z.string().trim().min(3, 'Add a short reason').max(300)
  }).parse(req.body);
  if (input.month < paidLeaveStartMonth()) return res.status(400).json({ error: `Paid leave balances start in ${paidLeaveStartMonth()}.` });
  if (input.month > businessDate().slice(0, 7)) return res.status(400).json({ error: 'Balances can only be adjusted up to the current month.' });
  const employee = await balanceEmployee(employeeId);
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const adjustment = await PaidLeaveAdjustment.create({ employeeId, month: input.month, days: input.days, reason: input.reason, createdBy: req.auth!.loginId });
  await audit(req, 'PAID_LEAVE_ADJUSTED', employeeId, { month: input.month, days: input.days, reason: input.reason });
  // The balance carries forward: payroll from this month on must be reviewed again.
  await flagPayrollForLeave(employeeId, [{ startDate: `${input.month}-01`, endDate: monthBounds(input.month).end }]);
  const [row] = await paidLeaveRows([employee], input.month);
  res.status(201).json({ adjustment, balance: row });
} catch (e) { next(e); } });
router.delete('/admin/leaves/balances/:employeeId/adjustments/:adjustmentId', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = paramId(req.params.employeeId);
  const adjustment = await PaidLeaveAdjustment.findOneAndDelete({ _id: req.params.adjustmentId, employeeId }).lean();
  if (!adjustment) return res.status(404).json({ error: 'Adjustment not found' });
  await audit(req, 'PAID_LEAVE_ADJUSTMENT_REMOVED', employeeId, { month: adjustment.month, days: adjustment.days, reason: adjustment.reason });
  await flagPayrollForLeave(employeeId, [{ startDate: `${adjustment.month}-01`, endDate: monthBounds(adjustment.month).end }]);
  res.json({ removed: true });
} catch (e) { next(e); } });
router.get('/admin/leaves/balances', requireAuth, requireAdmin, async (req, res, next) => { try {
  const month = monthParam.default(businessDate().slice(0, 7)).parse(req.query.month || undefined);
  const employees = await Employee.find(employeesForMonth(monthBounds(month).start)).select('employeeId name department joiningDate leavingDate officeId').sort({ employeeId: 1 }).lean();
  res.json({ month, policyStartMonth: paidLeaveStartMonth(), rows: await paidLeaveRows(employees, month) });
} catch (e) { next(e); } });
router.post('/admin/leaves', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(leaveSchema, req.body); const employee = await Employee.findOne({ employeeId: input.employeeId, status: 'ACTIVE' }).lean(); if (!employee) return res.status(404).json({ error: 'Active employee not found' }); const overlap = await Leave.exists({ employeeId: employee.employeeId, status: { $in: ['PENDING', 'APPROVED'] }, startDate: { $lte: input.endDate }, endDate: { $gte: input.startDate } }); if (overlap) return res.status(409).json({ error: 'There is already a pending or approved leave covering some of these dates.' }); const usePaidLeave = input.leaveType !== 'UNPAID' && input.usePaidLeave === true; if (usePaidLeave && await paidLeaveAvailable(employee, input.startDate.slice(0, 7)) === 0) return res.status(409).json({ error: noPaidLeaveLeft(input.startDate.slice(0, 7), `${employee.name} has`) }); const days = leaveDays(input.startDate, input.endDate); const leave = await Leave.create({ ...input, usePaidLeave, employeeName: employee.name, days }); if (leave.status === 'APPROVED') await flagPayrollForLeave(employee.employeeId, [leave]); await audit(req, 'LEAVE_CREATED', input.employeeId, { leaveId: leave.id, status: input.status }); res.status(201).json(leave); } catch (e) { next(e); } });
router.patch('/admin/leaves/:leaveId', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(z.object({ leaveType: z.enum(['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER']).optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), reason: z.string().trim().max(500).optional(), status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), usePaidLeave: z.boolean().optional() }), req.body); const current = await Leave.findById(req.params.leaveId).lean(); if (!current) return res.status(404).json({ error: 'Leave record not found' }); if ((input.leaveType ?? current.leaveType) === 'UNPAID') input.usePaidLeave = false; if (input.usePaidLeave === true && current.usePaidLeave !== true) { const employee = await Employee.findOne({ employeeId: current.employeeId }).select('employeeId name department joiningDate leavingDate officeId').lean(); const month = (input.startDate || current.startDate).slice(0, 7); if (employee && await paidLeaveAvailable(employee, month, String(current._id)) === 0) return res.status(409).json({ error: noPaidLeaveLeft(month, `${employee.name} has`) }); } const nextStart = input.startDate || current.startDate; const nextEnd = input.endDate || current.endDate; if (nextEnd < nextStart) return res.status(400).json({ error: 'End date must be on or after start date' }); const nextStatus = input.status || current.status; if (['PENDING', 'APPROVED'].includes(nextStatus) && await Leave.exists({ _id: { $ne: current._id }, employeeId: current.employeeId, status: { $in: ['PENDING', 'APPROVED'] }, startDate: { $lte: nextEnd }, endDate: { $gte: nextStart } })) return res.status(409).json({ error: 'There is already a pending or approved leave covering some of these dates.' }); const days = leaveDays(nextStart, nextEnd); const leave = await Leave.findByIdAndUpdate(req.params.leaveId, { ...input, days }, { new: true, runValidators: true }).lean(); if (current.status === 'APPROVED' || leave?.status === 'APPROVED') await flagPayrollForLeave(current.employeeId, [current, { startDate: nextStart, endDate: nextEnd }]); await audit(req, 'LEAVE_UPDATED', current.employeeId, { leaveId: current._id.toString(), fields: Object.keys(input) }); res.json(leave); } catch (e) { next(e); } });
router.delete('/admin/leaves/:leaveId', requireAuth, requireAdmin, async (req, res, next) => { try { const leave = await Leave.findByIdAndDelete(req.params.leaveId).lean(); if (!leave) return res.status(404).json({ error: 'Leave record not found' }); if (leave.status === 'APPROVED') await flagPayrollForLeave(leave.employeeId, [leave]); await audit(req, 'LEAVE_DELETED', leave.employeeId, { leaveId: leave._id.toString() }); res.json({ ok: true }); } catch (e) { next(e); } });
router.patch('/admin/employees/:employeeId/office', requireAuth, requireAdmin, async (req, res, next) => { try { const employeeId = paramId(req.params.employeeId); const officeId = z.string().min(1).parse(req.body.officeId); const office = await Office.findOne({ _id: officeId, status: 'ACTIVE' }).lean(); if (!office) return res.status(404).json({ error: 'Active office not found' }); const employee = await Employee.findOneAndUpdate({ employeeId }, { officeId: office._id }, { new: true }).populate('officeId').lean(); if (!employee) return res.status(404).json({ error: 'Employee not found' }); await audit(req, 'EMPLOYEE_OFFICE_ASSIGNED', employeeId, { officeId: office._id.toString() }); res.json(employee); } catch (e) { next(e); } });
router.get('/admin/dashboard', requireAuth, requireAdmin, async (_req, res, next) => { try { const date = businessDate(); const month = date.slice(0,7); const [employees, attendance, reportsToday, reportsThisMonth, employeesWithReports] = await Promise.all([Employee.find({ status: 'ACTIVE' }).select('employeeId name department designation').sort({ employeeId: 1 }).lean(), Attendance.find({ date }).lean(), EodReport.countDocuments({ reportDate: date, status: 'SUBMITTED' }), EodReport.countDocuments({ reportDate: { $regex: `^${month}` }, status: 'SUBMITTED' }), EodReport.distinct('employeeId', { reportDate: date, status: 'SUBMITTED' })]); // Today's status from the punch-in time (same rules as reports and payroll); a super admin's correction wins.
  for (const row of attendance as any[]) if (row.punchIn?.timestamp && !(row.manuallyAdjusted && row.statusOverridden)) row.status = punchInStatus(row.punchIn.timestamp);
  const attendanceByEmployee = new Map(attendance.map(row => [row.employeeId, row])); const presentStatuses = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY']); const todayRows = employees.map(employee => { const record = attendanceByEmployee.get(employee.employeeId); const present = !!record && (presentStatuses.has(record.status) || !!record.punchIn); return { employeeId: employee.employeeId, name: employee.name, department: employee.department, designation: employee.designation, status: present ? 'PRESENT' : 'ABSENT', attendance: record || null }; }); const presentRows = todayRows.filter(row => row.status === 'PRESENT'); const absentRows = todayRows.filter(row => row.status === 'ABSENT'); res.json({ date, totalEmployees: employees.length, present: presentRows.length, late: attendance.filter(row => row.status === 'LATE').length, halfDay: attendance.filter(row => row.status === 'HALF_DAY').length, afterNoon: attendance.filter(row => row.status === 'ABSENT' && row.punchIn).length, incomplete: attendance.filter(row => row.status === 'INCOMPLETE').length, absent: absentRows.length, notYetPunched: absentRows.length, presentEmployees: presentRows, absentEmployees: absentRows, eod: { reportsToday, employeesSubmittedToday: employeesWithReports.length, employeesMissingToday: Math.max(employees.length - employeesWithReports.length, 0), reportsThisMonth } }); } catch(e) { next(e); } });

// Dashboard: what needs an admin's attention, and who is away. Separate from /admin/dashboard so either can fail alone.
const shiftDay = (date: string, days: number) => { const day = new Date(`${date}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + days); return day.toISOString().slice(0, 10); };
router.get('/admin/dashboard/overview', requireAuth, requireAdmin, async (_req, res, next) => { try {
  const today = businessDate();
  const weekEnd = shiftDay(today, 7);
  const yesterday = shiftDay(today, -1);
  const [employees, pending, pendingTotal, pendingStarted, approved, holidays, reviewPeriods, reviewRecords, openYesterday] = await Promise.all([
    Employee.find({ status: 'ACTIVE' }).select('employeeId name department').lean(),
    // Soonest leave first: those are the most urgent decisions.
    Leave.find({ status: 'PENDING' }).sort({ startDate: 1, createdAt: 1 }).limit(5).lean(),
    Leave.countDocuments({ status: 'PENDING' }),
    Leave.countDocuments({ status: 'PENDING', startDate: { $lte: today } }),
    Leave.find({ status: 'APPROVED', startDate: { $lte: weekEnd }, endDate: { $gte: today } }).sort({ startDate: 1, endDate: 1 }).lean(),
    Holiday.find({ status: 'ACTIVE', endDate: { $gte: today } }).sort({ startDate: 1 }).limit(3).select('title startDate endDate').lean(),
    PayrollRecord.distinct('period', { reviewRequired: true }),
    PayrollRecord.countDocuments({ reviewRequired: true }),
    Attendance.find({ date: yesterday, 'punchIn.timestamp': { $exists: true }, $or: [{ punchOut: null }, { punchOut: { $exists: false } }] }).select('employeeId').lean()
  ]);
  const people = new Map(employees.map(employee => [employee.employeeId, employee]));
  const leaveRow = (leave: any) => ({ id: String(leave._id), employeeId: leave.employeeId, name: people.get(leave.employeeId)?.name ?? leave.employeeName, department: people.get(leave.employeeId)?.department ?? null, leaveType: leave.leaveType, startDate: leave.startDate, endDate: leave.endDate, days: leave.days, usePaidLeave: leave.usePaidLeave });
  const active = approved.filter(leave => people.has(leave.employeeId));
  res.json({
    date: today,
    leaveRequests: { total: pendingTotal, started: pendingStarted, soonest: pending.map(leave => ({ ...leaveRow(leave), reason: leave.reason ?? '', started: leave.startDate <= today })) },
    onLeaveToday: active.filter(leave => leave.startDate <= today).map(leaveRow),
    upcomingLeave: active.filter(leave => leave.startDate > today).map(leaveRow),
    holidays: holidays.map(holiday => ({ title: holiday.title, startDate: holiday.startDate, endDate: holiday.endDate })),
    payrollReview: { records: reviewRecords, periods: (reviewPeriods as string[]).sort() },
    missedPunchOut: { date: yesterday, employees: openYesterday.filter(row => people.has(row.employeeId)).map(row => ({ employeeId: row.employeeId, name: people.get(row.employeeId)!.name })) }
  });
} catch (e) { next(e); } });

const reportQuery = (query: any, employeeOnly?: string) => {
  const status = query.status ? z.enum(['DRAFT', 'SUBMITTED']).parse(query.status) : undefined;
  const source = query.source ? z.enum(['portal', 'whatsapp_migration']).parse(query.source) : undefined;
  const date = query.date ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(query.date) : undefined;
  const month = query.month ? z.string().regex(/^\d{4}-\d{2}$/).parse(query.month) : undefined;
  const year = query.year ? z.string().regex(/^\d{4}$/).parse(query.year) : undefined;
  // Date range (inclusive), e.g. a week. A single `date` still wins over a range.
  const from = query.from ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(query.from) : undefined;
  const to = query.to ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(query.to) : undefined;
  const page = Math.max(1, Math.trunc(Number(query.page)) || 1); const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.limit)) || 20));
  const employeeId = employeeOnly || (query.employeeId ? employeeIdSchema.parse(query.employeeId) : undefined);
  const employeeFilter = employeeId ? { employeeId: new RegExp(`^${String(employeeId).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}$`, 'i') } : {};
  const filter: any = { ...employeeFilter, ...(status ? { status } : {}), ...(source ? { source } : {}), ...(date ? { reportDate: date } : {}), ...(month ? { reportDate: { $regex: `^${month}` } } : {}), ...(year ? { reportDate: { $regex: `^${year}` } } : {}) };
  if (from || to) filter.reportDate = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (date) filter.reportDate = date;
  return { filter, page, limit };
};
// An employee may correct a submitted report on the day they submitted it (business timezone); from the next day
// it is locked and only an admin can change it. Reports imported from WhatsApp are never editable by employees.
const reportSource = (report: any) => report.source || (report.sourceMessageId || report.migrationBatchId ? 'whatsapp_migration' : 'portal');
const editableToday = (report: any) => report.status === 'SUBMITTED' && reportSource(report) === 'portal' && !!report.submittedAt && businessDate(new Date(report.submittedAt)) === businessDate();
function employeeEditRefusal(report: any, input: any) {
  if (reportSource(report) !== 'portal') return 'Reports imported from WhatsApp cannot be edited.';
  if (!editableToday(report)) return 'A submitted report can only be edited on the day it was submitted. Ask an admin if it needs a change.';
  if (input.status && input.status !== 'SUBMITTED') return 'A submitted report cannot be turned back into a draft.';
  if (input.reportDate && input.reportDate !== report.reportDate) return 'The date of a submitted report cannot be changed.';
  return null;
}
const alreadySubmitted = (report: any) => ({
  error: `You already submitted a report for ${new Date(`${report.reportDate}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}.`,
  code: 'EOD_ALREADY_SUBMITTED',
  reportId: String(report._id),
  reportDate: report.reportDate,
  editableToday: editableToday(report)
});
const reportResponse = (report: any) => ({ ...report, reportDate: report.reportDate || report.date, source: report.source || (report.sourceMessageId || report.migrationBatchId ? 'whatsapp_migration' : 'portal'), id: String(report._id), _id: undefined });
router.get('/employee/eod-reports', requireAuth, requireEmployee, async (req, res, next) => { try { const { filter, page, limit } = reportQuery(req.query, req.auth!.employeeId); const [rows, total] = await Promise.all([EodReport.find(filter).sort({ reportDate: -1, updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), EodReport.countDocuments(filter)]); res.json({ rows: rows.map(report => ({ ...reportResponse(report), editableToday: editableToday(report) })), page, limit, total, pages: Math.ceil(total / limit) }); } catch (e) { next(e); } });
router.get('/admin/eod-reports', requireAuth, requireAdmin, async (req, res, next) => { try { const search = req.query.search ? z.string().trim().max(120).parse(req.query.search) : undefined; const matching = search ? await Employee.find({ $or: [{ employeeId: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, { name: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }] }).select('employeeId').lean() : []; const employeeOnly = search ? (matching.length ? undefined : '__NO_MATCH__') : undefined; const { filter, page, limit } = reportQuery(req.query, employeeOnly); if (search && matching.length) filter.employeeId = { $in: matching.map(item => item.employeeId) }; const [rows, total] = await Promise.all([EodReport.find(filter).sort({ reportDate: -1, updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), EodReport.countDocuments(filter)]); res.json({ rows: rows.map(reportResponse), page, limit, total, pages: Math.ceil(total / limit) }); } catch (e) { next(e); } });
router.post('/employee/eod-reports', requireAuth, requireEmployee, async (req, res, next) => { try { const input = parse(eodReportSchema, req.body); if (input.reportDate > businessDate()) return res.status(400).json({ error: 'Report date cannot be in the future' }); if (input.status === 'SUBMITTED' && !input.reportContent.trim()) return res.status(400).json({ error: 'Report content is required before submitting' }); const employee = await Employee.findOne({ employeeId: req.auth!.employeeId, status: 'ACTIVE' }).lean(); if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const existing = await EodReport.findOne({ employeeId: employee.employeeId, reportDate: input.reportDate });
  if (existing?.status === 'SUBMITTED') return res.status(409).json(alreadySubmitted(existing));
  if (existing) {
    Object.assign(existing, input, input.status === 'SUBMITTED' ? { submittedAt: new Date() } : {});
    await existing.save();
    await audit(req, input.status === 'SUBMITTED' ? 'EOD_REPORT_SUBMITTED' : 'EOD_REPORT_UPDATED', employee.employeeId, { reportId: existing.id, reportDate: existing.reportDate });
    return res.json({ ...reportResponse(existing.toObject()), editableToday: editableToday(existing), continuedDraft: true });
  }
  let report;
  try { report = await EodReport.create({ ...input, employeeId: employee.employeeId, employeeName: employee.name, submittedAt: input.status === 'SUBMITTED' ? new Date() : undefined }); }
  catch (error: any) {
    // Two saves at the same moment (e.g. a double tap): answer as if the other one had arrived first.
    if (error?.code !== 11000) throw error;
    const other = await EodReport.findOne({ employeeId: employee.employeeId, reportDate: input.reportDate });
    if (other?.status === 'SUBMITTED') return res.status(409).json(alreadySubmitted(other));
    return res.status(409).json({ error: 'A draft for this day was just saved. Open it from My reports to continue.', code: 'EOD_DRAFT_EXISTS', reportId: other ? String(other._id) : undefined });
  } await audit(req, input.status === 'SUBMITTED' ? 'EOD_REPORT_SUBMITTED' : 'EOD_REPORT_DRAFTED', employee.employeeId, { reportId: report.id, reportDate: input.reportDate }); res.status(201).json(reportResponse(report.toObject())); } catch (e) { next(e); } });
router.get('/eod-reports/:reportId', requireAuth, async (req, res, next) => { try { const filter: any = { _id: req.params.reportId }; if (req.auth!.role === 'EMPLOYEE') filter.employeeId = req.auth!.employeeId; const report = await EodReport.findOne(filter).lean(); if (!report) return res.status(404).json({ error: 'EOD report not found' }); res.json(req.auth!.role === 'EMPLOYEE' ? { ...reportResponse(report), editableToday: editableToday(report) } : reportResponse(report)); } catch (e) { next(e); } });
router.patch('/eod-reports/:reportId', requireAuth, async (req, res, next) => { try { const input = parse(eodReportSchema.partial(), req.body); const filter: any = { _id: req.params.reportId }; if (req.auth!.role === 'EMPLOYEE') filter.employeeId = req.auth!.employeeId; const current = await EodReport.findOne(filter); if (!current) return res.status(404).json({ error: 'EOD report not found' }); const wasSubmitted = current.status === 'SUBMITTED'; if (req.auth!.role === 'EMPLOYEE' && wasSubmitted) { const refusal = employeeEditRefusal(current, input); if (refusal) return res.status(403).json({ error: refusal }); } const nextStatus = input.status || current.status; if (nextStatus === 'SUBMITTED' && !(input.reportContent ?? current.reportContent).trim()) return res.status(400).json({ error: 'Report content is required before submitting' }); if (input.reportDate && input.reportDate > businessDate()) return res.status(400).json({ error: 'Report date cannot be in the future' }); Object.assign(current, input, nextStatus === 'SUBMITTED' && !current.submittedAt ? { submittedAt: new Date() } : {}, wasSubmitted ? { editedAt: new Date(), editedBy: req.auth!.loginId } : {}); await current.save(); await audit(req, wasSubmitted ? 'EOD_REPORT_EDITED' : nextStatus === 'SUBMITTED' ? 'EOD_REPORT_SUBMITTED' : 'EOD_REPORT_UPDATED', current.employeeId, { reportId: current.id, reportDate: current.reportDate, ...(wasSubmitted ? { by: req.auth!.role } : {}) }); res.json(req.auth!.role === 'EMPLOYEE' ? { ...reportResponse(current.toObject()), editableToday: editableToday(current) } : reportResponse(current.toObject())); } catch (e) { next(e); } });
router.delete('/admin/eod-reports/:reportId', requireAuth, requireAdmin, async (req, res, next) => { try { const report = await EodReport.findByIdAndDelete(req.params.reportId).lean(); if (!report) return res.status(404).json({ error: 'EOD report not found' }); await audit(req, 'EOD_REPORT_DELETED', report.employeeId, { reportId: report.id, reportDate: report.reportDate }); res.json({ ok: true }); } catch (e) { next(e); } });
router.get('/admin/attendance', requireAuth, requireAdmin, async (req, res, next) => { try { const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date ?? businessDate()); const [employees, attendance, offices] = await Promise.all([Employee.find({ status: 'ACTIVE' }).select('employeeId name department designation').sort({ employeeId: 1 }).lean(), Attendance.find({ date }).lean(), Office.find().select('name locationLabel').lean()]); const officeLabels = new Map(offices.map((office: any) => [String(office._id), office.locationLabel || office.name])); const byEmployee = new Map(attendance.map((row: any) => [row.employeeId, row])); const withLocationName = (entry: any) => entry ? { ...entry, locationName: entry.locationName || entry.locationLabel || officeLabels.get(String(entry.officeId)) || 'Office location' } : entry; res.json({ date, rows: employees.map((employee: any) => { const row = byEmployee.get(employee.employeeId); return { employeeId: employee.employeeId, name: employee.name, department: employee.department, designation: employee.designation, attendance: row ? { ...row, punchIn: withLocationName(row.punchIn), punchOut: withLocationName(row.punchOut) } : null }; }) }); } catch(e) { next(e); } });
const attendanceCorrectionSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  punchInAt: z.string().datetime({ offset: true }).nullable().optional(),
  punchOutAt: z.string().datetime({ offset: true }).nullable().optional(),
  status: z.enum(['PRESENT','ABSENT','LATE','EARLY_LEAVE','HALF_DAY','ON_LEAVE','INCOMPLETE']).optional()
}).strict().refine(value => value.date !== undefined || value.punchInAt !== undefined || value.punchOutAt !== undefined || value.status !== undefined, { message: 'At least one attendance field must be changed' });
const attendanceAuditSnapshot = (record: any) => record ? ({
  employeeId: record.employeeId,
  date: record.date,
  punchInAt: record.punchIn?.timestamp ?? null,
  punchOutAt: record.punchOut?.timestamp ?? null,
  totalWorkingMinutes: record.totalWorkingMinutes ?? null,
  status: record.status ?? null,
  manuallyAdjusted: record.manuallyAdjusted ?? false
}) : null;
router.patch('/super-admin/attendance/:employeeId/:date', requireAuth, requireSuperAdmin, async (req, res, next) => { try {
  const employeeId = employeeIdSchema.parse(Array.isArray(req.params.employeeId) ? req.params.employeeId[0] : req.params.employeeId);
  const originalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(Array.isArray(req.params.date) ? req.params.date[0] : req.params.date);
  const input = parse(attendanceCorrectionSchema, req.body);
  const targetDate = input.date ?? originalDate;
  if (targetDate > businessDate()) return res.status(400).json({ error: 'Attendance cannot be moved to a future date' });
  if (input.punchInAt && businessDate(new Date(input.punchInAt)) !== targetDate) return res.status(400).json({ error: `The punch-in time must be on ${targetDate}.` });
  const employee = await Employee.findOne({ employeeId }).select('employeeId name status').lean();
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const affectedPeriods = Array.from(new Set([originalDate.slice(0, 7), targetDate.slice(0, 7)]));
  // Leave days use the carried-forward paid leave balance, so adding or removing one changes later months too.
  const leaveDayChanged = input.status === 'ON_LEAVE' || !!(await Attendance.exists({ employeeId, date: originalDate, status: 'ON_LEAVE' }));
  const affectedPayroll = await PayrollRecord.find({ employeeId, ...(leaveDayChanged ? payrollPeriodFilter(affectedPeriods) : { period: { $in: affectedPeriods } }), status: { $in: ['GENERATED', 'APPROVED', 'PUBLISHED'] } }).select('period status reviewRequired').lean();
  const current = await Attendance.findOne({ employeeId, date: originalDate });
  if (targetDate !== originalDate && await Attendance.exists({ employeeId, date: targetDate })) return res.status(409).json({ error: 'An attendance record already exists on the target date' });
  const before = attendanceAuditSnapshot(current?.toObject());
  const correction = buildAttendanceCorrection(current?.toObject() ?? { date: originalDate }, input, req.auth!.loginId);
  const record = current ?? new Attendance({ employeeId, date: originalDate });
  record.set('date', correction.date);
  record.set('punchIn', correction.punchIn);
  record.set('punchOut', correction.punchOut);
  record.set('totalWorkingMinutes', correction.totalWorkingMinutes);
  record.set('status', correction.status);
  record.set('statusOverridden', correction.statusOverridden);
  record.set('manuallyAdjusted', true);
  record.set('lastAdjustedBy', req.auth!.loginId);
  record.set('lastAdjustedAt', correction.lastAdjustedAt);
  await record.save();
  const reopenedPayrollPeriods = affectedPayroll.filter(payroll => ['APPROVED', 'PUBLISHED'].includes(payroll.status)).map(payroll => payroll.period);
  if (affectedPayroll.length) await PayrollRecord.updateMany(
    { _id: { $in: affectedPayroll.map(payroll => payroll._id) } },
    {
      $set: { status: 'GENERATED', reviewRequired: true, reviewReason: 'Attendance was corrected by a super admin after payroll generation' },
      $unset: { approvedAt: '', publishedAt: '', approvedBy: '', publishedBy: '' }
    }
  );
  const after = attendanceAuditSnapshot(record.toObject());
  await audit(req, 'ATTENDANCE_MANUALLY_CORRECTED', `${employeeId}:${originalDate}`, { before, after, affectedPayroll: affectedPayroll.map(payroll => ({ period: payroll.period, previousStatus: payroll.status, nextStatus: 'GENERATED' })) });
  res.json({ attendance: record.toObject(), payrollReviewRequired: affectedPayroll.map(payroll => payroll.period), reopenedPayrollPeriods });
} catch (e) { next(e); } });
router.post('/admin/employees', requireAuth, requireAdmin, async (req, res, next) => { try { const input: any = parse(employeeCreateSchema, req.body); if (!input.joiningDate) input.joiningDate = new Date(`${businessDate()}T00:00:00Z`); const [existingEmployee, existingUser, ...history] = await Promise.all([Employee.exists({ employeeId: input.employeeId }), User.exists({ loginId: input.employeeId }), Attendance.exists({ employeeId: input.employeeId }), Leave.exists({ employeeId: input.employeeId }), EodReport.exists({ employeeId: input.employeeId }), PayrollRecord.exists({ employeeId: input.employeeId }), EmployeeSalaryStructure.exists({ employeeId: input.employeeId }), OfferLetter.exists({ employeeId: input.employeeId })]); if (existingEmployee || existingUser) return res.status(409).json({ error: 'That employee ID is already in use.' }); if (history.some(Boolean)) return res.status(409).json({ error: 'That employee ID belonged to a removed employee and still has their attendance, payroll or offer letter history. Choose a new ID.' }); const employee = await Employee.create(input); try { await User.create({ loginId: input.employeeId, employeeId: input.employeeId, passwordHash: await hashPassword(input.employeeId), role: 'EMPLOYEE', mustChangePassword: false, passwordVersion: 2 }); } catch (error) { await Employee.deleteOne({ _id: employee._id }); throw error; } await audit(req, 'EMPLOYEE_CREATED', input.employeeId); res.status(201).json({ employee, initialPassword: input.employeeId }); } catch (e) { next(e); } });
router.post('/admin/employees/:employeeId/reset-password', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = paramId(req.params.employeeId);
  const input = parse(z.object({ newPassword: z.string().min(8, 'Temporary password must be at least 8 characters').max(200).optional() }), req.body ?? {});
  const employee = await Employee.findOne({ employeeId, status: 'ACTIVE' }).lean();
  if (!employee) return res.status(404).json({ error: 'Active employee not found' });
  const temporaryPassword = input.newPassword ?? employeeId;
  const user = await User.findOneAndUpdate(
    { loginId: employeeId, role: 'EMPLOYEE' },
    { $set: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: false }, $inc: { tokenVersion: 1 } },
    { new: true }
  );
  if (!user) return res.status(404).json({ error: 'Employee login account not found' });
  await audit(req, 'EMPLOYEE_PASSWORD_RESET', employeeId, { customTemporaryPassword: Boolean(input.newPassword) });
  res.json({ ok: true, mustChangePassword: false, ...(!input.newPassword ? { initialPassword: employeeId } : {}) });
} catch (e) { next(e); } });
router.patch('/admin/employees/:employeeId', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = paramId(req.params.employeeId);
  const input = parse(employeeCreateSchema.partial(), req.body);
  const nextEmployeeId = input.employeeId || employeeId;
  const current = await Employee.findOne({ employeeId }).lean();
  if (!current) return res.status(404).json({ error: 'Employee not found' });
  if (nextEmployeeId !== employeeId) {
    const [duplicateEmployee, duplicateUser, attendanceConflict, reportConflict, payrollConflict, leaveConflict, structureConflict, offerLetterConflict] = await Promise.all([
      Employee.findOne({ employeeId: nextEmployeeId, _id: { $ne: current._id } }).select('_id').lean(),
      User.findOne({ $or: [{ loginId: nextEmployeeId }, { employeeId: nextEmployeeId }], _id: { $ne: current._id } }).select('_id').lean(),
      Attendance.exists({ employeeId: nextEmployeeId }),
      EodReport.exists({ employeeId: nextEmployeeId }),
      PayrollRecord.exists({ employeeId: nextEmployeeId }),
      Leave.exists({ employeeId: nextEmployeeId }),
      EmployeeSalaryStructure.exists({ employeeId: nextEmployeeId }),
      OfferLetter.exists({ employeeId: nextEmployeeId })
    ]);
    if (duplicateEmployee || duplicateUser) return res.status(409).json({ error: 'That employee ID is already in use' });
    if (attendanceConflict || reportConflict || payrollConflict || leaveConflict || structureConflict || offerLetterConflict) return res.status(409).json({ error: 'The new employee ID already has historical records; choose an unused ID' });
    // Read receipts left behind by a removed employee with the new ID would collide; they hold no history.
    await Notification.deleteMany({ employeeId: nextEmployeeId });
    // Login-critical records first, so the employee can always sign in with the new ID.
    await Employee.updateOne({ _id: current._id }, { $set: { employeeId: nextEmployeeId } });
    await User.updateOne({ loginId: employeeId, role: 'EMPLOYEE' }, { $set: { loginId: nextEmployeeId, employeeId: nextEmployeeId } });
    await Promise.all([
      Attendance.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      Leave.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      AttendanceEvent.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      LocationEvent.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      Notification.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      EodReport.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      EmployeeSalaryStructure.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      PayrollRecord.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } }),
      OfferLetter.updateMany({ employeeId }, { $set: { employeeId: nextEmployeeId } })
    ]);
  }
  const employee = await Employee.findOneAndUpdate({ _id: current._id }, { $set: { ...input, employeeId: nextEmployeeId } }, { new: true, runValidators: true }).lean();
  await audit(req, 'EMPLOYEE_UPDATED', nextEmployeeId, { previousEmployeeId: employeeId, fields: Object.keys(input) });
  res.json({ employee });
} catch (e) { next(e); } });
router.delete('/admin/employees/:employeeId', requireAuth, requireAdmin, async (req, res, next) => { try { const employeeId = paramId(req.params.employeeId); const employee = await Employee.findOne({ employeeId }).lean(); if (!employee) return res.status(404).json({ error: 'Employee not found' }); await audit(req, 'EMPLOYEE_DELETED', employeeId, { biometricDataDeleted: true, attendanceHistoryPreserved: true }); await Promise.all([Employee.deleteOne({ employeeId }), User.deleteOne({ loginId: employeeId, role: 'EMPLOYEE' })]); res.json({ ok: true, employeeId }); } catch (e) { next(e); } });
router.patch('/admin/employees/:employeeId/status', requireAuth, requireAdmin, async (req, res, next) => { try { const employeeId = paramId(req.params.employeeId); const status = z.enum(['ACTIVE','DISABLED']).parse(req.body.status); const employee = await Employee.findOneAndUpdate({ employeeId }, status === 'DISABLED' ? { $set: { status, leavingDate: new Date(`${businessDate()}T00:00:00Z`) } } : { $set: { status }, $unset: { leavingDate: '' } }, { new: true }); if (!employee) return res.status(404).json({ error: 'Employee not found' }); await User.updateOne({ loginId: employeeId, role: 'EMPLOYEE' }, { $set: { status }, $inc: { tokenVersion: 1 } }); await audit(req, 'EMPLOYEE_STATUS_CHANGED', employeeId, { status }); res.json(employee); } catch (e) { next(e); } });
router.get('/admin/offices', requireAuth, requireAdmin, async (_req, res, next) => { try { res.json(await Office.find().sort({ createdAt: -1 }).lean()); } catch (e) { next(e); } });
// The internet address this request came from, so an admin at the office can add the office network in one tap.
router.get('/admin/network/my-ip', requireAuth, requireAdmin, (req, res) => { res.json({ ip: normalizeIp(req.ip) }); });
router.post('/admin/offices', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(officeSchema, req.body); await Office.updateMany({ status: 'ACTIVE' }, { status: 'INACTIVE' }); const office = await Office.create(input); await audit(req, 'OFFICE_CREATED', office.id); res.status(201).json(office); } catch(e) { next(e); } });
router.patch('/admin/offices/:officeId', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(officeSchema, req.body); await Office.updateMany({ _id: { $ne: req.params.officeId }, status: 'ACTIVE' }, { status: 'INACTIVE' }); const office = await Office.findByIdAndUpdate(req.params.officeId, input, { new: true, runValidators: true }); if (!office) return res.status(404).json({ error: 'Office not found' }); await audit(req, 'OFFICE_UPDATED', office.id); res.json(office); } catch(e) { next(e); } });
router.get('/offices', requireAuth, async (_req, res, next) => { try { res.json(await Office.find({ status: 'ACTIVE' }).lean()); } catch(e) { next(e); } });

router.get('/employee/me', requireAuth, requireEmployee, async (req, res, next) => { try { res.json(await Employee.findOne({ employeeId: req.auth!.employeeId }).populate('officeId').lean()); } catch(e) { next(e); } });
router.post('/employee/location/check', requireAuth, requireEmployee, async (req, res, next) => { try { const point = parse(coordinatesSchema, req.body); if (point.mocked) return res.status(422).json({ error: MOCK_LOCATION_MESSAGE, code: 'MOCK_LOCATION_DETECTED' }); const employee = await Employee.findOne({ employeeId: req.auth!.employeeId }).lean(); const office = await resolveOffice(employee); if (!validOfficeLocation(office)) return res.status(422).json({ error: 'No valid active office configured' }); const { maxAccuracy, boundaryAllowance } = accuracyLimits(office, point.device); const result = verifyGeofence(point, { latitude: office.latitude, longitude: office.longitude, radiusMeters: Math.max(office.radiusMeters, 20) }, maxAccuracy, boundaryAllowance); await LocationEvent.create({ employeeId: req.auth!.employeeId, latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, distanceFromOffice: result.distanceFromOffice, locationVerified: result.locationVerified, officeId: office._id, source: 'LOCATION_CHECK' }); res.json({ office: { id: office._id.toString(), name: office.name, locationLabel: office.locationLabel }, officeName: office.name, locationLabel: office.locationLabel, distanceMeters: result.distanceFromOffice, allowedRadiusMeters: Math.max(office.radiusMeters, 20), accuracy: point.accuracy, accuracyMeters: point.accuracy, insideOffice: result.locationVerified, ...result, maxAccuracyMeters: maxAccuracy }); } catch(e) { next(e); } });



// Employees see their attendance without any record of admin corrections.
const stripPunch = (punch: any) => { if (!punch) return punch; const { manuallyAdjusted, adjustedBy, adjustedAt, verificationMode, integrityFlags, ...rest } = punch; return rest; };
const forEmployee = (row: any) => { if (!row) return row; const { manuallyAdjusted, statusOverridden, lastAdjustedBy, lastAdjustedAt, ...rest } = row; return { ...rest, punchIn: stripPunch(rest.punchIn), punchOut: stripPunch(rest.punchOut) }; };
// Every day of a month for the signed-in employee — including absent days, leave, holidays and weekly offs —
// using the same calculation as the admin report and payroll.
router.get('/employee/attendance/month', requireAuth, requireEmployee, async (req, res, next) => { try {
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).default(businessDate().slice(0, 7)).parse(req.query.month || undefined);
  // Everything is read at once: the employee's own record is needed only to build the month, not to find its data.
  const employeeId = req.auth!.employeeId!;
  const employeeLoading = ownEmployee(req);
  const { start, end } = monthBounds(month);
  const [employee, attendance, leaves, holidays, first, ledger] = await Promise.all([
    employeeLoading,
    Attendance.find({ employeeId, date: { $gte: start, $lte: end } }).lean(),
    Leave.find({ employeeId, status: 'APPROVED', startDate: { $lte: end }, endDate: { $gte: start } }).lean(),
    Holiday.find({ status: 'ACTIVE', startDate: { $lte: end }, endDate: { $gte: start } }).lean(),
    Attendance.findOne({ employeeId }).sort({ date: 1 }).select('date').lean(),
    loadPaidLeaveLedgerFor([employeeId], employeeLoading.then(found => found ? [found] : []), month)
  ]);
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const paidLeaveOpening = openingFor(ledger, month);
  const report = buildMonthlyAttendance({ month, employees: [employee], attendance, leaves, holidays, paidLeaveOpening });
  const summary: any = report.summaries[0];
  const joined = employee.joiningDate ? new Date(employee.joiningDate).toISOString().slice(0, 7) : undefined;
  const firstMonth = [joined, first?.date?.slice(0, 7)].filter(Boolean).sort()[0] ?? businessDate().slice(0, 7);
  res.json({
    month, firstMonth,
    summary: { present: summary.present, absent: summary.absent, halfDays: summary.halfDays, halfDayMarks: summary.halfDayMarks, lateAdjustment: summary.lateAdjustment, late: summary.late, onLeave: summary.onLeave, paidLeave: summary.paidLeave, unpaidLeave: summary.unpaidLeave, paidLeaveBalance: summary.paidLeaveBalance ?? null, holidays: summary.holidays, weeklyOffs: summary.weeklyOffs, incomplete: summary.incompleteAttendance, lopDays: summary.lopDays, totalWorkingMinutes: summary.totalWorkingMinutes, workingDays: summary.totalWorkingDays },
    rows: report.rows.slice().reverse().map((row: any) => ({ date: row.date, status: row.status, ...(row.leavePaid === undefined ? {} : { leavePaid: row.leavePaid }), totalWorkingMinutes: row.totalWorkingMinutes, punchIn: stripPunch(row.punchIn), punchOut: stripPunch(row.punchOut) }))
  });
} catch (e) { next(e); } });
router.get('/employee/attendance/today', requireAuth, requireEmployee, async (req, res, next) => { try { res.json(forEmployee(await Attendance.findOne({ employeeId: req.auth!.employeeId, date: businessDate() }).lean())); } catch(e) { next(e); } });
router.get('/employee/attendance', requireAuth, requireEmployee, async (req, res, next) => { try { res.json((await Attendance.find({ employeeId: req.auth!.employeeId }).sort({ date: -1 }).lean()).map(forEmployee)); } catch(e) { next(e); } });
router.get('/admin/reports/monthly', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const employeeId = z.string().regex(/^(ALL|[A-Z]{2,10}\d{1,10})$/).default('ALL').parse(req.query.employeeId ?? 'ALL');
    const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).parse(req.query.month);
    const selectedDate = req.query.date ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date) : undefined;
    const { start, end } = monthBounds(month);
    const employees = await Employee.find(employeesForMonth(start, employeeId === 'ALL' ? {} : { employeeId })).select('employeeId name department joiningDate leavingDate officeId').sort({ employeeId: 1 }).lean();
    if (employeeId !== 'ALL' && !employees.length) return res.status(404).json({ error: 'Employee not found for this month' });
    const ids = employees.map(employee => employee.employeeId);
    const [attendance, leaves, holidays, offices, paidLeaveOpening] = await Promise.all([
      Attendance.find({ employeeId: { $in: ids }, date: { $gte: start, $lte: end } }).sort({ date: 1, employeeId: 1 }).lean(),
      Leave.find({ employeeId: { $in: ids }, status: 'APPROVED', startDate: { $lte: end }, endDate: { $gte: start } }).lean(),
      Holiday.find({ status: 'ACTIVE', startDate: { $lte: end }, endDate: { $gte: start } }).lean(),
      Office.find().select('name locationLabel').lean(),
      loadPaidLeaveOpening(employees, month)
    ]);
    const report = buildMonthlyAttendance({ employees, attendance, leaves, holidays, offices, month, paidLeaveOpening });
    if (selectedDate) report.rows = report.rows.filter(row => row.date === selectedDate);
    auditInBackground(req, 'MONTHLY_ATTENDANCE_VIEWED', employeeId, { month, employeeCount: employees.length });
    if (req.query.format === 'csv') {
      await audit(req, 'MONTHLY_ATTENDANCE_EXPORTED', employeeId, { month, employeeCount: employees.length });
      return res.type('text/csv').set('Content-Disposition', `attachment; filename="attendance-${month}-${employeeId.toLowerCase()}.csv"`).send(monthlyCsv(report));
    }
    res.json({ ...report, selectedDate: selectedDate ?? null, employeeId, summary: employeeId === 'ALL' ? null : report.summaries[0] ?? null });
  } catch(e) { next(e); }
});
router.get('/admin/reports/yearly', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = employeeIdSchema.parse(req.query.employeeId); const year = z.string().regex(/^\d{4}$/).parse(req.query.year);
  const employee = await Employee.findOne({ employeeId }).select('employeeId name department joiningDate leavingDate officeId').lean();
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const currentMonth = businessDate().slice(0, 7);
  const [attendance, leaves, holidays, firstRecord, ledger] = await Promise.all([
    Attendance.find({ employeeId, date: { $gte: `${year}-01-01`, $lte: `${year}-12-31` } }).lean(),
    Leave.find({ employeeId, status: 'APPROVED', startDate: { $lte: `${year}-12-31` }, endDate: { $gte: `${year}-01-01` } }).lean(),
    Holiday.find({ status: 'ACTIVE', startDate: { $lte: `${year}-12-31` }, endDate: { $gte: `${year}-01-01` } }).lean(),
    Attendance.findOne().sort({ date: 1 }).select('date').lean(),
    loadPaidLeaveLedger([employee], `${year}-12` < currentMonth ? `${year}-12` : currentMonth)
  ]);
  // The report starts when there is data for this employee: the later of the first attendance
  // record in the system (when the app went live) and the employee's joining month.
  const joinedDate = employee.joiningDate ? new Date(employee.joiningDate).toISOString().slice(0, 10) : undefined;
  const startDate = [firstRecord?.date, joinedDate].filter(Boolean).sort().at(-1) as string | undefined;
  const startMonth = startDate?.slice(0, 7) ?? currentMonth;
  // Days before the start are not counted at all (not as absent or LOP).
  const reportEmployee = { ...employee, joiningDate: startDate ?? employee.joiningDate };
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map(month => {
    if (month > currentMonth || month < startMonth) return { month, noData: true, present: 0, late: 0, halfDays: 0, absent: 0, lopDays: 0, hours: 0 };
    const summary: any = buildMonthlyAttendance({ month, employees: [reportEmployee], attendance: attendance.filter((row: any) => row.date.startsWith(month)), leaves, holidays, paidLeaveOpening: openingFor(ledger, month) }).summaries[0];
    return { month, present: summary.present, late: summary.late, halfDays: summary.halfDayMarks, absent: summary.absent, lopDays: Math.max(0, summary.lopDays - summary.notEmployedDays), hours: Math.round(summary.totalWorkingMinutes / 60) };
  });
  res.json({ employeeId, year, startMonth, months });
} catch (e) { next(e); } });
router.get('/admin/audit-logs', requireAuth, requireAdmin, async (_req, res, next) => { try { const limit = Math.min(Math.max(Number(_req.query.limit) || 100, 1), 500); const search = z.string().trim().max(120).optional().parse(_req.query.search); const escaped = search?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const query: any = escaped ? { $or: [{ actor: new RegExp(escaped, 'i') }, { action: new RegExp(escaped, 'i') }, { target: new RegExp(escaped, 'i') }] } : {}; res.json(await AuditLog.find(query).sort({ timestamp: -1 }).limit(limit).lean()); } catch(e) { next(e); } });
// Attendance punches (location-verified).
// The geofence is evaluated on the server from the submitted GPS reading.
// Writes are conditional so a double tap or a second device cannot overwrite
// an existing punch.
const punchLabel = { PUNCH_IN: 'punch in', PUNCH_OUT: 'punch out' } as const;
// Laptops have no GPS chip; their browser location comes from the operating system and is rougher,
// so they get their own accuracy limit. The extra boundary allowance stays at the phone limit.
const accuracyLimits = (office: any, device?: string) => {
  const phone = office.maxGpsAccuracyMeters ?? env.MAX_GPS_ACCURACY_METERS;
  const laptop = Math.max(phone, office.laptopMaxGpsAccuracyMeters ?? 500);
  return device === 'desktop' ? { maxAccuracy: laptop, boundaryAllowance: phone } : { maxAccuracy: phone, boundaryAllowance: Number.POSITIVE_INFINITY };
};
const MOCK_LOCATION_MESSAGE = 'This phone reports that its location comes from a fake GPS app. Turn off mock locations (Settings > Developer options) and try again.';
// A punch-out this soon after the punch-in is almost always a second tap on the button (it turns from Punch in to
// Punch out as soon as the first tap is saved), not someone leaving.
export const MIN_PUNCH_OUT_GAP_MS = 2 * 60_000;
const minutesText = (ms: number) => { const minutes = Math.max(1, Math.round(ms / 60_000)); return `${minutes} minute${minutes === 1 ? '' : 's'}`; };
const punchHandler = (type: 'PUNCH_IN' | 'PUNCH_OUT') => async (req: any, res: any, next: any) => { try {
  const point = parse(coordinatesSchema, req.body);
  // The phone itself says the position is fake: refuse it (see services/locationIntegrity.ts).
  if (point.mocked) {
    void AuditLog.create({ actor: req.auth!.loginId, actorRole: req.auth!.role, action: `${type}_MOCK_LOCATION_REFUSED`, target: req.auth!.employeeId, ip: req.ip, userAgent: req.get('user-agent') }).catch(() => undefined);
    return res.status(422).json({ error: MOCK_LOCATION_MESSAGE, code: 'MOCK_LOCATION_DETECTED' });
  }
  const employee = await Employee.findOne({ employeeId: req.auth!.employeeId }).lean();
  if (!employee || employee.status !== 'ACTIVE') return res.status(403).json({ error: 'Your employee account is not active. Please contact admin.' });
  const office = await resolveOffice(employee);
  if (!validOfficeLocation(office)) return res.status(422).json({ error: 'The office location has not been set up yet. Please contact admin.', code: 'OFFICE_NOT_CONFIGURED' });
  const { maxAccuracy, boundaryAllowance } = accuracyLimits(office, point.device);
  const radius = Math.max(office.radiusMeters, 20);
  const geo = verifyGeofence(point, { latitude: office.latitude, longitude: office.longitude, radiusMeters: radius }, maxAccuracy, boundaryAllowance);
  const location = { officeName: office.name, distanceMeters: Math.round(geo.distanceFromOffice), allowedRadiusMeters: radius, accuracyMeters: Math.round(point.accuracy), maxAccuracyMeters: maxAccuracy };
  if (!geo.accuracyVerified) return res.status(422).json({ error: `Your GPS signal is too weak (±${location.accuracyMeters} m, needs ±${maxAccuracy} m or better). ${point.device === 'desktop' ? 'Turn on Windows location and try again, or punch from your phone.' : 'Turn on precise location, move near a window, and try again.'}`, code: 'GPS_ACCURACY_TOO_LOW', location });
  if (!geo.locationVerified) return res.status(422).json({ error: `You are about ${location.distanceMeters} m from ${office.name}. You need to be within ${radius} m to ${punchLabel[type]}.`, code: 'OUTSIDE_ALLOWED_RADIUS', location });
  const timestamp = new Date();
  const date = businessDate(timestamp);
  const employeeId = employee.employeeId;
  // Signs of a faked location that are not proof: kept on the punch for admins to review.
  const previousReadings = await LocationEvent.find({ employeeId, timestamp: { $gte: new Date(timestamp.getTime() - 45 * 24 * 60 * 60_000) } }).sort({ timestamp: -1 }).limit(300).select('latitude longitude timestamp').lean().catch(() => []);
  const integrityFlags = assessLocation({ point, now: timestamp, previous: previousReadings as any[], ip: req.ip, officeIps: (office as any).networkIps });
  const payload = { timestamp, locationName: office.locationLabel || office.name, latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, distanceFromOffice: geo.distanceFromOffice, officeId: office._id, locationVerified: true, verificationMode: 'LOCATION', device: point.device ?? 'mobile', ...(integrityFlags.length ? { integrityFlags } : {}) };
  let attendance: any;
  if (type === 'PUNCH_IN') {
    try {
      attendance = await Attendance.findOneAndUpdate({ employeeId, date, punchIn: { $exists: false } }, { $set: { punchIn: payload, status: punchInStatus(timestamp) } }, { upsert: true, new: true });
    } catch (error: any) {
      // Already punched in (a double tap, a second device, or a retry after the first answer was lost): say so,
      // with the saved punch, so the app shows it instead of leaving the person unsure whether it was recorded.
      if (error?.code === 11000) return res.status(409).json({ error: 'You have already punched in today.', code: 'ALREADY_PUNCHED_IN', attendance: forEmployee(await Attendance.findOne({ employeeId, date }).lean().catch(() => null)) });
      throw error;
    }
  } else {
    const existing: any = await Attendance.findOne({ employeeId, date }).lean();
    if (!existing?.punchIn) return res.status(409).json({ error: 'You have not punched in today, so you cannot punch out.', code: 'NOT_PUNCHED_IN' });
    if (existing.punchOut) return res.status(409).json({ error: 'You have already punched out today.', code: 'ALREADY_PUNCHED_OUT', attendance: forEmployee(existing) });
    const sincePunchIn = timestamp.getTime() - new Date(existing.punchIn.timestamp).getTime();
    if (sincePunchIn < MIN_PUNCH_OUT_GAP_MS) return res.status(409).json({ error: `You punched in only ${minutesText(sincePunchIn)} ago, so this punch out was not recorded (it looked like a second tap). If you are leaving, try again in a couple of minutes.`, code: 'PUNCH_OUT_TOO_SOON', attendance: forEmployee(existing) });
    const totalWorkingMinutes = Math.max(0, Math.round(sincePunchIn / 60000));
    attendance = await Attendance.findOneAndUpdate({ _id: existing._id, punchOut: null }, { $set: { punchOut: payload, totalWorkingMinutes } }, { new: true });
    if (!attendance) return res.status(409).json({ error: 'You have already punched out today.', code: 'ALREADY_PUNCHED_OUT', attendance: forEmployee(await Attendance.findOne({ _id: existing._id }).lean().catch(() => null)) });
  }
  // The punch is saved above. The history and audit rows are secondary: if one of them fails, the employee must
  // still be told the punch was recorded (an error here made people think it was lost and tap again), so a
  // failure is logged for follow-up instead of being returned.
  const sideWrites = await Promise.allSettled([
    AttendanceEvent.create({ employeeId, type, timestamp, payload }),
    LocationEvent.create({ employeeId, timestamp, latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, distanceFromOffice: geo.distanceFromOffice, locationVerified: true, officeId: office._id, source: type }),
    audit(req, type === 'PUNCH_IN' ? 'PUNCH_IN_SUCCESS' : 'PUNCH_OUT_SUCCESS', employeeId, { distanceMeters: location.distanceMeters, accuracyMeters: location.accuracyMeters, ...(integrityFlags.length ? { integrityFlags } : {}) })
  ]);
  for (const outcome of sideWrites) if (outcome.status === 'rejected') console.error('[PUNCH_HISTORY_WRITE_FAILED]', JSON.stringify({ requestId: req.id, employeeId, type, date, message: (outcome.reason as Error)?.message }));
  res.status(201).json({ ...forEmployee(attendance.toObject()), verification: 'LOCATION', location });
} catch (e) { next(e); } };
router.post(['/attendance/punch-in', '/employee/attendance/PUNCH_IN'], requireAuth, requireEmployee, punchHandler('PUNCH_IN'));
router.post(['/attendance/punch-out', '/employee/attendance/PUNCH_OUT'], requireAuth, requireEmployee, punchHandler('PUNCH_OUT'));
// Legacy URL kept for older cached web builds.
router.post('/attendance/location-only/:type', requireAuth, requireEmployee, (req, res, next) => {
  const type = String(req.params.type).toUpperCase();
  if (type !== 'PUNCH_IN' && type !== 'PUNCH_OUT') return res.status(404).json({ error: 'Attendance action not found' });
  return punchHandler(type)(req, res, next);
});
// Holiday and announcement management.
router.get('/admin/holidays', requireAuth, requireAdmin, async (req, res, next) => { try {
  const status = z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional().parse(req.query.status);
  const search = z.string().trim().max(160).optional().parse(req.query.search);
  const escaped = search?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const query: any = { ...(status ? { status } : {}), ...(escaped ? { title: new RegExp(escaped, 'i') } : {}) };
  res.json(await Holiday.find(query).sort({ startDate: 1, createdAt: -1 }).lean());
} catch (e) { next(e); } });
router.post('/admin/holidays', requireAuth, requireAdmin, async (req, res, next) => { try {
  const input = parse(holidaySchema, req.body); await validateTargets(input.officeIds ?? [], input.departments ?? []);
  const holiday = await Holiday.create({ ...input, createdBy: req.auth!.loginId, updatedBy: req.auth!.loginId });
  await audit(req, 'HOLIDAY_CREATED', holiday.id, { title: holiday.title }); res.status(201).json(holiday);
} catch (e) { next(e); } });
router.patch('/admin/holidays/:holidayId', requireAuth, requireAdmin, async (req, res, next) => { try {
  const input = parse(holidayPatchSchema, req.body); if (input.officeIds || input.departments) await validateTargets(input.officeIds ?? [], input.departments ?? []); if (input.startDate || input.endDate) { const existing = await Holiday.findById(req.params.holidayId).select('startDate endDate').lean(); if (existing && (input.endDate ?? existing.endDate) < (input.startDate ?? existing.startDate)) return res.status(400).json({ error: 'End date must be on or after start date' }); }
  const holiday = await Holiday.findByIdAndUpdate(req.params.holidayId, { ...input, updatedBy: req.auth!.loginId }, { new: true, runValidators: true }).lean();
  if (!holiday) return res.status(404).json({ error: 'Holiday not found' }); await audit(req, 'HOLIDAY_UPDATED', String(holiday._id), { fields: Object.keys(input) }); res.json(holiday);
} catch (e) { next(e); } });
router.delete('/admin/holidays/:holidayId', requireAuth, requireAdmin, async (req, res, next) => { try {
  const holiday = await Holiday.findByIdAndUpdate(req.params.holidayId, { status: 'ARCHIVED', updatedBy: req.auth!.loginId }, { new: true }).lean();
  if (!holiday) return res.status(404).json({ error: 'Holiday not found' }); await audit(req, 'HOLIDAY_ARCHIVED', String(holiday._id)); res.json(holiday);
} catch (e) { next(e); } });
const holidayAudienceQuery = (employee: any) => ({ status: 'ACTIVE', $or: [{ officeIds: { $size: 0 } }, ...(employee.officeId ? [{ officeIds: employee.officeId }] : [])], $and: [{ $or: [{ departments: { $size: 0 } }, ...(employee.department ? [{ departments: employee.department }] : [])] }] });
router.get('/employee/holidays', requireAuth, requireEmployee, async (req, res, next) => { try { const employee = await ownEmployee(req, true); if (!employee) return res.status(404).json({ error: 'Employee not found' }); res.json(await Holiday.find(holidayAudienceQuery(employee)).sort({ startDate: 1 }).lean()); } catch (e) { next(e); } });
router.get('/employee/holidays/:holidayId', requireAuth, requireEmployee, async (req, res, next) => { try { const employee = await ownEmployee(req, true); if (!employee) return res.status(404).json({ error: 'Employee not found' }); const holiday = await Holiday.findOne({ _id: req.params.holidayId, ...holidayAudienceQuery(employee) }).lean(); if (!holiday) return res.status(404).json({ error: 'Holiday not found' }); res.json(holiday); } catch (e) { next(e); } });

router.get('/admin/announcements', requireAuth, requireAdmin, async (req, res, next) => { try { const status = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED', 'EXPIRED']).optional().parse(req.query.status); const search = z.string().trim().max(160).optional().parse(req.query.search); const query: any = { ...(status === 'EXPIRED' ? { $or: [{ status: 'EXPIRED' }, { status: 'PUBLISHED', expiresAt: { $lte: new Date() } }] } : status ? { status } : {}), ...(search ? { title: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } : {}) }; res.json(await Announcement.find(query).sort({ createdAt: -1 }).lean()); } catch (e) { next(e); } });
// After an announcement is created, edited or published, push it to phones if it is now live (sent once).
router.use('/admin/announcements', (req, res, next) => { if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) void sendDueAnnouncementPushes().catch(error => console.warn('Announcement push failed', (error as Error).message)); }); next(); });
router.post('/admin/announcements', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(announcementCreateSchema, req.body); await validateTargets(input.officeIds, input.departments); if (input.status === 'PUBLISHED' && input.publishAt && input.publishAt > new Date()) return res.status(400).json({ error: 'Use draft status for a future publication time' }); const announcement = await Announcement.create({ ...input, createdBy: req.auth!.loginId, updatedBy: req.auth!.loginId, ...(input.status === 'PUBLISHED' ? { publishedBy: req.auth!.loginId } : {}) }); await audit(req, input.status === 'PUBLISHED' ? 'ANNOUNCEMENT_PUBLISHED' : 'ANNOUNCEMENT_CREATED', announcement.id, { title: announcement.title }); res.status(201).json(announcement); } catch (e) { next(e); } });
router.patch('/admin/announcements/:announcementId', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(announcementPatchSchema, req.body); const current = await Announcement.findById(req.params.announcementId).lean(); if (!current) return res.status(404).json({ error: 'Announcement not found' }); if (current.status !== 'DRAFT' && (input.title || input.body || input.officeIds || input.departments || input.targetRoles)) return res.status(400).json({ error: 'Only draft announcements can change content or audience' }); if (input.officeIds || input.departments) await validateTargets(input.officeIds ?? [], input.departments ?? []); const announcement = await Announcement.findByIdAndUpdate(req.params.announcementId, { ...input, updatedBy: req.auth!.loginId }, { new: true, runValidators: true }).lean(); await audit(req, 'ANNOUNCEMENT_UPDATED', current.id, { fields: Object.keys(input) }); res.json(announcement); } catch (e) { next(e); } });
router.post('/admin/announcements/:announcementId/publish', requireAuth, requireAdmin, async (req, res, next) => { try { const current = await Announcement.findById(req.params.announcementId).lean(); if (!current) return res.status(404).json({ error: 'Announcement not found' }); if (current.status !== 'DRAFT') return res.status(400).json({ error: 'Only draft announcements can be published' }); if (current.expiresAt && current.expiresAt <= new Date()) return res.status(400).json({ error: 'Announcement has already expired' }); const announcement = await Announcement.findByIdAndUpdate(current._id, { status: 'PUBLISHED', publishAt: current.publishAt ?? new Date(), publishedBy: req.auth!.loginId, updatedBy: req.auth!.loginId }, { new: true }).lean(); await audit(req, 'ANNOUNCEMENT_PUBLISHED', current.id); res.json(announcement); } catch (e) { next(e); } });
router.post('/admin/announcements/:announcementId/archive', requireAuth, requireAdmin, async (req, res, next) => { try { const announcement = await Announcement.findByIdAndUpdate(req.params.announcementId, { status: 'ARCHIVED', archivedBy: req.auth!.loginId, updatedBy: req.auth!.loginId }, { new: true }).lean(); if (!announcement) return res.status(404).json({ error: 'Announcement not found' }); await audit(req, 'ANNOUNCEMENT_ARCHIVED', announcement.id); res.json(announcement); } catch (e) { next(e); } });
router.get('/employee/announcements', requireAuth, requireEmployee, async (req, res, next) => { try { const employee = await ownEmployee(req, true); if (!employee) return res.status(404).json({ error: 'Employee not found' }); const [announcements, notifications] = await Promise.all([Announcement.find(visibleAnnouncementQuery(employee)).sort({ publishAt: -1, createdAt: -1 }).lean(), Notification.find({ employeeId: employee.employeeId }).select('announcementId readAt').lean()]); const reads = new Map(notifications.map(item => [String(item.announcementId), item.readAt])); const missing = announcements.filter(item => !reads.has(String(item._id))); if (missing.length) await ensureEmployeeNotifications(employee, missing); res.json(announcements.map(item => ({ ...item, readAt: reads.get(String(item._id)) ?? null }))); } catch (e) { next(e); } });
router.get('/employee/announcements/:announcementId', requireAuth, requireEmployee, async (req, res, next) => { try { const employee = await ownEmployee(req, true); if (!employee) return res.status(404).json({ error: 'Employee not found' }); const announcement = await Announcement.findOne({ _id: req.params.announcementId, ...visibleAnnouncementQuery(employee) }).lean(); if (!announcement) return res.status(404).json({ error: 'Announcement not found' }); await ensureEmployeeNotifications(employee); const notification = await Notification.findOne({ employeeId: employee.employeeId, announcementId: announcement._id }).select('readAt').lean(); res.json({ ...announcement, readAt: notification?.readAt ?? null }); } catch (e) { next(e); } });
router.get('/employee/notifications', requireAuth, requireEmployee, async (req, res, next) => { try { const employee = await ownEmployee(req, true); if (!employee) return res.status(404).json({ error: 'Employee not found' }); await ensureEmployeeNotifications(employee); res.json(await Notification.find({ employeeId: employee.employeeId }).sort({ createdAt: -1 }).lean()); } catch (e) { next(e); } });
router.patch('/employee/notifications/:notificationId/read', requireAuth, requireEmployee, async (req, res, next) => { try { const notification = await Notification.findOneAndUpdate({ _id: req.params.notificationId, employeeId: req.auth!.employeeId }, { readAt: new Date() }, { new: true }).lean(); if (!notification) return res.status(404).json({ error: 'Notification not found' }); res.json(notification); } catch (e) { next(e); } });
router.patch('/employee/announcements/:announcementId/read', requireAuth, requireEmployee, async (req, res, next) => { try { const notification = await Notification.findOneAndUpdate({ announcementId: req.params.announcementId, employeeId: req.auth!.employeeId }, { readAt: new Date() }, { new: true }).lean(); if (!notification) return res.status(404).json({ error: 'Announcement not found' }); res.json(notification); } catch (e) { next(e); } });
const periodProblem = (period: string) => { const current = businessDate().slice(0, 7); if (period > current) return 'Payroll cannot be generated for a future month.'; if (period === current && businessDate() !== monthBounds(period).end) return `Payroll for this month can be generated from ${monthBounds(period).end}, once the month is complete.`; return null; };
const payrollPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must use YYYY-MM');
const salaryInput = z.object({ employeeId: employeeIdSchema, effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), currency: z.string().trim().regex(/^[A-Z]{3}$/).default('INR'), monthlyGrossSalary: z.number().finite().positive().optional(), basicSalary: z.number().finite().nonnegative().default(0), hra: z.number().finite().nonnegative().default(0), otherAllowances: z.number().finite().nonnegative().default(0), bonus: z.number().finite().nonnegative().default(0), overtime: z.number().finite().nonnegative().default(0), otherEarnings: z.number().finite().nonnegative().default(0), pf: z.number().finite().nonnegative().default(0), professionalTax: z.number().finite().nonnegative().default(0), tds: z.number().finite().nonnegative().default(0), lopDays: z.number().finite().nonnegative().default(0), paymentMethod: z.string().trim().max(80).optional(), paymentReference: z.string().trim().max(120).optional() });
const salaryFields = ['basicSalary', 'hra', 'otherAllowances', 'bonus', 'overtime', 'otherEarnings', 'pf', 'professionalTax', 'tds'] as const;
// LOP is counted in half days, like attendance. An admin may override the calculated value, with an optional reason.
const lopDaysSchema = z.number().finite().nonnegative().refine(value => Number.isInteger(value * 2), 'LOP days must be in steps of half a day');
const lopReasonSchema = z.string().trim().max(300).optional();
// A one-off extra payment for the month (incentive, reimbursement…), shown as its own line on the slip.
const extraAllowanceLabelSchema = z.string().trim().max(60).optional();
const DEFAULT_EXTRA_ALLOWANCE_LABEL = 'Extra Allowance';
const payrollEditInput = z.object({ currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(), monthlyGrossSalary: z.number().finite().positive().optional(), basicSalary: z.number().finite().nonnegative().optional(), hra: z.number().finite().nonnegative().optional(), otherAllowances: z.number().finite().nonnegative().optional(), bonus: z.number().finite().nonnegative().optional(), overtime: z.number().finite().nonnegative().optional(), otherEarnings: z.number().finite().nonnegative().optional(), pf: z.number().finite().nonnegative().optional(), professionalTax: z.number().finite().nonnegative().optional(), tds: z.number().finite().nonnegative().optional(), otherDeductions: z.number().finite().nonnegative().optional(), lopDays: lopDaysSchema.optional(), lopReason: lopReasonSchema, extraAllowance: z.number().finite().nonnegative().optional(), extraAllowanceLabel: extraAllowanceLabelSchema }).refine(value => Object.keys(value).filter(key => key !== 'lopReason').length > 0, 'At least one payroll field is required');
const payrollGenerateInput = z.object({ period: payrollPeriod, employeeId: employeeIdSchema, monthlyGrossSalary: z.number().finite().nonnegative(), lopDays: lopDaysSchema, lopReason: lopReasonSchema, acknowledgeIncompleteAttendance: z.boolean().optional(), extraAllowance: z.number().finite().nonnegative().default(0), extraAllowanceLabel: extraAllowanceLabelSchema, pf: z.number().finite().nonnegative().default(0), professionalTax: z.number().finite().nonnegative().default(0), tds: z.number().finite().nonnegative().default(0), otherDeductions: z.number().finite().nonnegative().default(0) });
// Payroll rules the admin screens show: how the gross is split into earnings.
router.get('/admin/payroll/config', requireAuth, requireAdmin, (_req, res) => { res.json({ earningsSplit: EARNINGS_SPLIT }); });
router.get('/admin/payroll/salary-structures', requireAuth, requireAdmin, async (req, res, next) => { try { const employeeId = z.string().optional().parse(req.query.employeeId); res.json(await EmployeeSalaryStructure.find(employeeId ? { employeeId } : {}).sort({ employeeId: 1, effectiveFrom: -1 }).lean()); } catch (e) { next(e); } });
router.post('/admin/payroll/salary-structures', requireAuth, requireAdmin, async (req, res, next) => { try { const { monthlyGrossSalary, ...input } = parse(salaryInput, req.body); if (monthlyGrossSalary !== undefined) Object.assign(input, Object.fromEntries(splitGross(monthlyGrossSalary).map(line => [line.field, line.amount])), { bonus: 0, overtime: 0, otherEarnings: 0 }); else if (!(input.basicSalary > 0)) return res.status(400).json({ error: 'Enter the monthly gross salary' }); const employee = await Employee.findOne({ employeeId: input.employeeId, status: 'ACTIVE' }).lean(); if (!employee) return res.status(404).json({ error: 'Active employee not found' }); const structure = await EmployeeSalaryStructure.create({ ...input, createdBy: req.auth!.loginId }); await audit(req, 'SALARY_STRUCTURE_CREATED', input.employeeId, { structureId: structure.id, effectiveFrom: input.effectiveFrom }); res.status(201).json(structure); } catch (e) { next(e); } });
router.get('/admin/payroll', requireAuth, requireAdmin, async (req, res, next) => { try { const period = payrollPeriod.parse(req.query.period); const status = z.enum(['DRAFT', 'GENERATED', 'APPROVED', 'PUBLISHED']).optional().parse(req.query.status); const employeeId = z.string().optional().parse(req.query.employeeId); const rows = await PayrollRecord.find({ period, ...(status ? { status } : {}), ...(employeeId ? { employeeId } : {}) }).sort({ employeeId: 1 }).lean(); res.json({ period, rows, summary: rows.reduce((a: any, row: any) => ({ employees: a.employees + 1, gross: a.gross + row.grossEarnings, deductions: a.deductions + row.totalDeductions, net: a.net + row.netSalary }), { employees: 0, gross: 0, deductions: 0, net: 0 }) }); } catch (e) { next(e); } });
router.get('/admin/payroll/preview', requireAuth, requireAdmin, async (req, res, next) => { try { const period = payrollPeriod.parse(req.query.period); const employeeId = employeeIdSchema.parse(req.query.employeeId); const employee = await Employee.findOne(employeesForMonth(monthBounds(period).start, { employeeId })).lean(); if (!employee) return res.status(404).json({ error: 'Employee not found for this month' }); const bounds = monthBounds(period); const [attendance, leaves, holidays, offices] = await Promise.all([Attendance.find({ employeeId, date: { $regex: `^${period}-` } }).lean(), Leave.find({ employeeId, status: 'APPROVED', startDate: { $lte: bounds.end }, endDate: { $gte: bounds.start } }).lean(), Holiday.find({ status: 'ACTIVE', startDate: { $lte: bounds.end }, endDate: { $gte: bounds.start } }).lean(), Office.find().lean()]); const summary: any = buildMonthlyAttendance({ month: period, employees: [employee], attendance, leaves, holidays, offices, paidLeaveOpening: await loadPaidLeaveOpening([employee], period) }).summaries[0]; res.json({ employeeId, period, employee: { name: employee.name, employeeId }, attendance: summary, requiresAttendanceReview: summary.incompleteAttendanceDays > 0, earningsSplit: EARNINGS_SPLIT }); } catch (e) { next(e); } });
router.post('/admin/payroll/generate', requireAuth, requireAdmin, async (req, res, next) => { try { const period = payrollPeriod.parse(req.body.period); const problem = periodProblem(period); if (problem) return res.status(400).json({ error: problem }); const employees = await Employee.find(employeesForMonth(monthBounds(period).start)).lean(); const [attendance, leaves, holidays, offices] = await Promise.all([Attendance.find({ date: { $regex: `^${period}-` } }).lean(), Leave.find({ status: 'APPROVED', startDate: { $lte: monthBounds(period).end }, endDate: { $gte: monthBounds(period).start } }).lean(), Holiday.find({ status: 'ACTIVE', startDate: { $lte: monthBounds(period).end }, endDate: { $gte: monthBounds(period).start } }).lean(), Office.find().lean()]); const report = buildMonthlyAttendance({ month: period, employees, attendance, leaves, holidays, offices, paidLeaveOpening: await loadPaidLeaveOpening(employees, period) }); const summaries = new Map(report.summaries.map(item => [item.employeeId, item])); const created: any[] = []; const skipped: any[] = []; for (const employee of employees) { const structure = await EmployeeSalaryStructure.findOne({ employeeId: employee.employeeId, effectiveFrom: { $lte: `${period}-31` } }).sort({ effectiveFrom: -1 }).lean(); if (!structure) { skipped.push({ employeeId: employee.employeeId, reason: 'Missing salary configuration' }); continue; } const summary = summaries.get(employee.employeeId)!; if (summary.incompleteAttendanceDays > 0) { skipped.push({ employeeId: employee.employeeId, reason: 'Incomplete attendance requires review', incompleteAttendanceDays: summary.incompleteAttendanceDays }); continue; } const values: any = Object.fromEntries(salaryFields.map(field => [field, Number((structure as any)[field] || 0)])); const calc = calculatePayroll({ ...values, totalCalendarDays: summary.totalCalendarDays, lopDays: summary.lopDays }); const attendanceSnapshot = { totalCalendarDays: summary.totalCalendarDays, weeklyOffDays: summary.weeklyOffs, workingDays: summary.totalWorkingDays, presentDays: summary.presentDays, absentDays: summary.absent, halfDays: summary.halfDays, paidLeaveDays: summary.paidLeaveDays, unpaidLeaveDays: summary.unpaidLeaveDays, holidayDays: summary.holidays, incompleteAttendanceDays: summary.incompleteAttendanceDays, lopDays: summary.lopDays }; const existing = await PayrollRecord.findOne({ employeeId: employee.employeeId, period }); if (existing) { if (existing.status !== 'GENERATED') { skipped.push({ employeeId: employee.employeeId, reason: 'Already approved or published' }); continue; } const updated = await PayrollRecord.findByIdAndUpdate(existing._id, { currency: structure.currency, employeeSnapshot: { name: employee.name, designation: employee.designation, department: employee.department }, salarySnapshot: structure, ...calc, ...attendanceSnapshot, attendanceSnapshot, generatedAt: new Date(), reviewRequired: false, reviewReason: null }, { new: true, runValidators: true }).lean(); created.push(updated); await audit(req, 'PAYROLL_REGENERATED', employee.employeeId, { period, payrollId: existing.id }); continue; } const record = await PayrollRecord.create({ employeeId: employee.employeeId, period, currency: structure.currency, employeeSnapshot: { name: employee.name, designation: employee.designation, department: employee.department }, salarySnapshot: structure, ...calc, ...attendanceSnapshot, attendanceSnapshot, status: 'GENERATED', generatedAt: new Date(), salarySlipReference: `SLIP-${period.replace('-', '')}-${employee.employeeId}` }); created.push(record); await audit(req, 'PAYROLL_GENERATED', employee.employeeId, { period, payrollId: record.id }); } res.status(201).json({ period, created, skipped }); } catch (e) { next(e); } });
router.patch('/admin/payroll/:payrollId', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(payrollEditInput, req.body); const current = await PayrollRecord.findById(req.params.payrollId); if (!current) return res.status(404).json({ error: 'Payroll record not found' }); if (!['GENERATED', 'APPROVED', 'PUBLISHED'].includes(current.status)) return res.status(409).json({ error: 'Only generated, approved, or published payroll can be edited' }); const snapshot: any = { ...(current.salarySnapshot || {}) }; for (const field of salaryFields) if (input[field] !== undefined) snapshot[field] = input[field]; if (input.otherDeductions !== undefined) snapshot.otherDeductions = input.otherDeductions; if (input.monthlyGrossSalary !== undefined) snapshot.monthlyGrossSalary = input.monthlyGrossSalary; const previousLopDays = Number(current.lopDays || 0); const lopDays = input.lopDays ?? previousLopDays; if (current.totalCalendarDays && lopDays > current.totalCalendarDays) return res.status(400).json({ error: 'LOP days cannot exceed the days in the month' }); if (lopDays !== previousLopDays) { snapshot.manualLopDays = lopDays; snapshot.lopAdjustmentReason = input.lopReason || undefined; } const manualGross = snapshot.monthlyGrossSalary !== undefined && snapshot.monthlyGrossSalary !== null; let calc: any; if (manualGross) { /* Payroll entered as a monthly gross: deductions come from this edit or from the record itself (never from salary settings). */ for (const field of ['pf', 'professionalTax', 'tds', 'otherDeductions'] as const) snapshot[field] = input[field] ?? Number((current as any)[field] ?? 0); if (input.extraAllowance !== undefined) snapshot.extraAllowance = input.extraAllowance; if (input.extraAllowanceLabel !== undefined || (snapshot.extraAllowance && !snapshot.extraAllowanceLabel)) snapshot.extraAllowanceLabel = input.extraAllowanceLabel || snapshot.extraAllowanceLabel || DEFAULT_EXTRA_ALLOWANCE_LABEL; calc = calculatePayroll({ basicSalary: 0, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: snapshot.pf, professionalTax: snapshot.professionalTax, tds: snapshot.tds, otherDeductions: snapshot.otherDeductions, monthlyGrossSalary: Number(snapshot.monthlyGrossSalary), extraAllowance: Number(snapshot.extraAllowance || 0), totalCalendarDays: current.totalCalendarDays, manualLopDays: lopDays }); snapshot.earningsBreakup = splitGross(Number(snapshot.monthlyGrossSalary)); Object.assign(calc, breakupFields(snapshot.earningsBreakup), { otherEarnings: calc.extraAllowance ?? 0 }); } else { calc = calculatePayroll({ ...Object.fromEntries(salaryFields.map(field => [field, Number(snapshot[field] || 0)])), otherDeductions: Number(snapshot.otherDeductions ?? current.otherDeductions ?? 0), totalCalendarDays: current.totalCalendarDays, lopDays } as any); } if (calc.netSalary < 0) return res.status(400).json({ error: 'Deductions are larger than the gross salary. Net salary cannot be negative.' }); const previousStatus = current.status; Object.assign(current, { ...calc, lopDays, presentDays: presentDaysAfterLop({ presentDays: Number(current.presentDays || 0), baseLopDays: previousLopDays, lopDays, workingDays: Number(current.workingDays || 0), paidLeaveDays: Number(current.paidLeaveDays || 0) }), salarySnapshot: snapshot, ...(input.currency ? { currency: input.currency } : {}) }); if (['APPROVED', 'PUBLISHED'].includes(previousStatus)) { current.status = 'GENERATED'; current.approvedAt = undefined; current.approvedBy = undefined; current.publishedAt = undefined; current.publishedBy = undefined; } await current.save(); await audit(req, 'PAYROLL_UPDATED', current.employeeId, { period: current.period, payrollId: current.id, previousStatus, status: current.status, fields: Object.keys(input), ...(lopDays !== previousLopDays ? { lopChange: { from: previousLopDays, to: lopDays, reason: input.lopReason || undefined } } : {}) }); res.json(current); } catch (e) { next(e); } });
 router.delete('/admin/payroll/:payrollId', requireAuth, requireAdmin, async (req, res, next) => { try { const current = await PayrollRecord.findById(req.params.payrollId).lean(); if (!current) return res.status(404).json({ error: 'Payroll record not found' }); if (!['GENERATED', 'APPROVED', 'PUBLISHED'].includes(current.status)) return res.status(409).json({ error: 'Only generated, approved, or published payroll can be deleted' }); await PayrollRecord.deleteOne({ _id: current._id }); await audit(req, 'PAYROLL_DELETED', current.employeeId, { period: current.period, payrollId: current.id, status: current.status }); res.json({ ok: true }); } catch (e) { next(e); } });
router.post('/admin/payroll/:payrollId/approve', requireAuth, requireAdmin, async (req, res, next) => { try { const current = await PayrollRecord.findById(req.params.payrollId); if (!current) return res.status(404).json({ error: 'Payroll record not found' }); if (current.status !== 'GENERATED') return res.status(409).json({ error: 'Only generated payroll can be approved' }); if ((current as any).reviewRequired && req.body?.confirmReviewed !== true) return res.status(409).json({ error: `This payroll needs review: ${(current as any).reviewReason || 'attendance or leave changed after it was generated'}. Regenerate it, or confirm you have reviewed it.`, code: 'REVIEW_REQUIRED' }); (current as any).reviewRequired = false; (current as any).reviewReason = undefined; current.status = 'APPROVED'; current.approvedAt = new Date(); current.approvedBy = req.auth!.loginId; await current.save(); await audit(req, 'PAYROLL_APPROVED', current.employeeId, { period: current.period, payrollId: current.id }); res.json(current); } catch (e) { next(e); } });
router.post('/admin/payroll/:payrollId/publish', requireAuth, requireAdmin, async (req, res, next) => { try { const current = await PayrollRecord.findById(req.params.payrollId); if (!current) return res.status(404).json({ error: 'Payroll record not found' }); if (current.status !== 'APPROVED') return res.status(409).json({ error: 'Only approved payroll can be published' }); const updated = Boolean((current as any).employeeNotifiedAt); current.status = 'PUBLISHED'; current.publishedAt = new Date(); current.publishedBy = req.auth!.loginId; (current as any).employeeNotifiedAt = new Date(); (current as any).employeeSeenAt = undefined; await current.save(); await audit(req, 'PAYROLL_PUBLISHED', current.employeeId, { period: current.period, payrollId: current.id }); res.json(current); void notifySalarySlipPublished({ _id: current._id, employeeId: current.employeeId, period: current.period }, updated); } catch (e) { next(e); } });
router.post('/admin/payroll/:payrollId/unpublish', requireAuth, requireAdmin, async (req, res, next) => { try { const reason = z.string().trim().max(300).optional().parse(req.body?.reason) || undefined; const current = await PayrollRecord.findById(req.params.payrollId).lean(); if (!current) return res.status(404).json({ error: 'Payroll record not found' }); if (current.status !== 'PUBLISHED') return res.status(409).json({ error: 'Only published payroll can be unpublished' }); const updated = await PayrollRecord.findOneAndUpdate({ _id: current._id, status: 'PUBLISHED' }, { $set: { status: 'APPROVED' }, $unset: { publishedAt: 1, publishedBy: 1 } }, { new: true }).lean(); if (!updated) return res.status(409).json({ error: 'This payroll changed while you were unpublishing it. Refresh and try again.' }); await audit(req, 'PAYROLL_UNPUBLISHED', current.employeeId, { period: current.period, payrollId: String(current._id), previousPublishedAt: current.publishedAt, previousPublishedBy: current.publishedBy, reason }); res.json(updated); } catch (e) { next(e); } });
// Admins can view any slip, including one not yet approved (watermarked as a draft), so it can be checked before approval and publishing.
router.get('/admin/payroll/:payrollId/slip.pdf', requireAuth, requireAdmin, async (req, res, next) => { try { const inline = req.query.inline === '1'; const record = await PayrollRecord.findById(req.params.payrollId).lean(); if (!record || !['GENERATED', 'APPROVED', 'PUBLISHED'].includes(record.status)) return res.status(404).json({ error: 'Salary slip not found' }); await audit(req, inline ? 'SALARY_SLIP_PREVIEWED' : 'SALARY_SLIP_DOWNLOADED', record.employeeId, { period: record.period, payrollId: String(record._id), status: record.status }); res.type('application/pdf').set('Cache-Control', 'no-store').set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${record.salarySlipReference}.pdf"`).send(salarySlipPdf(record, { draft: record.status === 'GENERATED' })); } catch (e) { next(e); } });
router.get('/employee/payroll', requireAuth, requireEmployee, async (req, res, next) => { try { const period = z.string().regex(/^\d{4}-\d{2}$/).optional().parse(req.query.period); res.json(await PayrollRecord.find({ employeeId: req.auth!.employeeId, status: 'PUBLISHED', ...(period ? { period } : {}) }).sort({ period: -1 }).lean()); } catch (e) { next(e); } });
// The employee has seen these published slips (or all of them when no IDs are given): clears them from the notification bell.
router.patch('/employee/payroll/seen', requireAuth, requireEmployee, async (req, res, next) => { try { const ids = z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(100).optional().parse(req.body?.payrollIds); const result = await PayrollRecord.updateMany({ employeeId: req.auth!.employeeId, status: 'PUBLISHED', employeeSeenAt: { $exists: false }, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { employeeSeenAt: new Date() } }); res.json({ updated: result.modifiedCount ?? 0 }); } catch (e) { next(e); } });
router.get('/employee/payroll/:payrollId/slip.pdf', requireAuth, requireEmployee, async (req, res, next) => { try { const record = await PayrollRecord.findOne({ _id: req.params.payrollId, employeeId: req.auth!.employeeId, status: 'PUBLISHED' }).lean(); if (!record) return res.status(404).json({ error: 'Published salary slip not found' }); await audit(req, 'SALARY_SLIP_DOWNLOADED', record.employeeId, { period: record.period, payrollId: record.id }); res.type('application/pdf').set('Cache-Control', 'no-store').set('Content-Disposition', `attachment; filename="${record.salarySlipReference}.pdf"`).send(salarySlipPdf(record)); } catch (e) { next(e); } });
router.post('/admin/payroll/generate-manual', requireAuth, requireAdmin, async (req, res, next) => { try { const input = parse(payrollGenerateInput, req.body); const problem = periodProblem(input.period); if (problem) return res.status(400).json({ error: problem }); const employee = await Employee.findOne(employeesForMonth(monthBounds(input.period).start, { employeeId: input.employeeId })).lean(); if (!employee) return res.status(404).json({ error: 'Employee not found for this month' }); const bounds = monthBounds(input.period); const [attendance, leaves, holidays, offices] = await Promise.all([Attendance.find({ employeeId: input.employeeId, date: { $regex: `^${input.period}-` } }).lean(), Leave.find({ employeeId: input.employeeId, status: 'APPROVED', startDate: { $lte: bounds.end }, endDate: { $gte: bounds.start } }).lean(), Holiday.find({ status: 'ACTIVE', startDate: { $lte: bounds.end }, endDate: { $gte: bounds.start } }).lean(), Office.find().lean()]); const summary: any = buildMonthlyAttendance({ month: input.period, employees: [employee], attendance, leaves, holidays, offices, paidLeaveOpening: await loadPaidLeaveOpening([employee], input.period) }).summaries[0]; // Days with a punch-in but no punch-out: the admin may generate anyway once they confirm it. Those days are paid and shown as present (add them to LOP to make them unpaid).
  const incompleteDays = Number(summary.incompleteAttendanceDays || 0); if (incompleteDays > 0 && input.acknowledgeIncompleteAttendance !== true) return res.status(400).json({ error: `${incompleteDays} day(s) have a punch-in without a punch-out. Confirm to generate anyway, or correct them in Attendance first.`, code: 'INCOMPLETE_ATTENDANCE', incompleteAttendanceDays: incompleteDays }); if (input.lopDays > summary.totalCalendarDays) return res.status(400).json({ error: 'LOP days cannot exceed the days in the month' }); if (input.monthlyGrossSalary <= 0) return res.status(400).json({ error: 'Enter the monthly gross salary before generating payroll.' }); const calc: any = calculatePayroll({ basicSalary: 0, hra: 0, otherAllowances: 0, bonus: 0, overtime: 0, otherEarnings: 0, pf: input.pf, professionalTax: input.professionalTax, tds: input.tds, otherDeductions: input.otherDeductions, monthlyGrossSalary: input.monthlyGrossSalary, extraAllowance: input.extraAllowance, totalCalendarDays: summary.totalCalendarDays, manualLopDays: input.lopDays }); const earningsBreakup = splitGross(input.monthlyGrossSalary); Object.assign(calc, breakupFields(earningsBreakup), { otherEarnings: calc.extraAllowance ?? 0 }); const extraAllowanceLabel = input.extraAllowanceLabel || DEFAULT_EXTRA_ALLOWANCE_LABEL; if (calc.netSalary < 0) return res.status(400).json({ error: 'Deductions are larger than the gross salary. Net salary cannot be negative.' }); const attendanceSnapshot = { totalCalendarDays: summary.totalCalendarDays, weeklyOffDays: summary.weeklyOffs, workingDays: summary.totalWorkingDays, presentDays: summary.presentDays, absentDays: summary.absent, halfDays: summary.halfDays, paidLeaveDays: summary.paidLeaveDays, unpaidLeaveDays: summary.unpaidLeaveDays, holidayDays: summary.holidays, incompleteAttendanceDays: summary.incompleteAttendanceDays, calculatedLopDays: summary.lopDays }; const lopOverride = input.lopDays !== summary.lopDays ? { lopDays: input.lopDays, calculatedLopDays: summary.lopDays, reason: input.lopReason || undefined } : undefined; const presentDays = presentDaysAfterLop({ presentDays: summary.presentDays + incompleteDays, baseLopDays: summary.lopDays, lopDays: input.lopDays, workingDays: summary.totalWorkingDays, paidLeaveDays: summary.paidLeaveDays }); const existing = await PayrollRecord.findOne({ employeeId: input.employeeId, period: input.period }); if (existing && existing.status !== 'GENERATED') return res.status(409).json({ error: 'Payroll is already approved or published' }); const record = existing ? await PayrollRecord.findByIdAndUpdate(existing._id, { currency: 'INR', employeeSnapshot: { name: employee.name, designation: employee.designation, department: employee.department }, salarySnapshot: { monthlyGrossSalary: input.monthlyGrossSalary, extraAllowance: input.extraAllowance, extraAllowanceLabel, pf: input.pf, professionalTax: input.professionalTax, tds: input.tds, otherDeductions: input.otherDeductions, manualLopDays: input.lopDays, lopAdjustmentReason: lopOverride?.reason, earningsBreakup }, ...calc, ...attendanceSnapshot, lopDays: input.lopDays, presentDays, attendanceSnapshot, generatedAt: new Date(), reviewRequired: false, reviewReason: null }, { new: true, runValidators: true }).lean() : await PayrollRecord.create({ employeeId: input.employeeId, period: input.period, currency: 'INR', employeeSnapshot: { name: employee.name, designation: employee.designation, department: employee.department }, salarySnapshot: { monthlyGrossSalary: input.monthlyGrossSalary, extraAllowance: input.extraAllowance, extraAllowanceLabel, pf: input.pf, professionalTax: input.professionalTax, tds: input.tds, otherDeductions: input.otherDeductions, manualLopDays: input.lopDays, lopAdjustmentReason: lopOverride?.reason, earningsBreakup }, ...calc, ...attendanceSnapshot, lopDays: input.lopDays, presentDays, attendanceSnapshot, status: 'GENERATED', generatedAt: new Date(), salarySlipReference: `SLIP-${input.period.replace('-', '')}-${input.employeeId}` }); await audit(req, existing ? 'PAYROLL_REGENERATED_MANUAL' : 'PAYROLL_GENERATED_MANUAL', input.employeeId, { period: input.period, payrollId: record.id, ...(lopOverride ? { lopOverride } : {}), ...(incompleteDays ? { incompleteAttendanceAcknowledged: incompleteDays } : {}), ...(input.extraAllowance ? { extraAllowance: { amount: input.extraAllowance, label: extraAllowanceLabel } } : {}) }); res.status(existing ? 200 : 201).json(record); } catch (e) { next(e); } });
// Phone notifications: how many employees admins can reach.
router.get('/admin/push/reach', requireAuth, requireAdmin, async (_req, res, next) => { try { res.json(await pushReach()); } catch (e) { next(e); } });
// Phone notifications: the employee's devices register here.
router.get('/employee/push/config', requireAuth, requireEmployee, (_req, res) => { res.json({ webPushKey: webPushPublicKey() }); });
const pushDeviceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('web'), subscription: z.object({ endpoint: z.string().url().max(1000).refine(url => url.startsWith('https://'), 'Push endpoint must use https'), expirationTime: z.number().nullable().optional(), keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) }) }),
  z.object({ kind: z.literal('expo'), token: z.string().regex(/^(Expo|Exponent)PushToken\[[^\]]{1,200}\]$/, 'Invalid Expo push token') })
]);
router.post('/employee/push/devices', requireAuth, requireEmployee, async (req, res, next) => { try {
  const input = pushDeviceSchema.parse(req.body);
  const key = input.kind === 'web' ? input.subscription.endpoint : input.token;
  // Moves the device to whoever is signed in on it now.
  const fields = { employeeId: req.auth!.employeeId, kind: input.kind, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) };
  await PushDevice.updateOne({ key }, input.kind === 'web' ? { $set: { ...fields, subscription: input.subscription } } : { $set: fields, $unset: { subscription: 1 } }, { upsert: true });
  // At most 10 devices per employee: the oldest registrations go first.
  const extra = await PushDevice.find({ employeeId: req.auth!.employeeId }).sort({ updatedAt: -1 }).skip(10).select('_id').lean();
  if (extra.length) await PushDevice.deleteMany({ _id: { $in: extra.map(device => device._id) } });
  res.status(201).json({ registered: true });
} catch (e) { next(e); } });
router.post('/employee/push/devices/remove', requireAuth, requireEmployee, async (req, res, next) => { try {
  const { key } = z.object({ key: z.string().min(1).max(1000) }).parse(req.body);
  await PushDevice.deleteOne({ key, employeeId: req.auth!.employeeId });
  res.json({ removed: true });
} catch (e) { next(e); } });

// Offer letters (upload, notify, view, download): see offerLetters.ts.
router.use(offerLetterRoutes);

export default router;
