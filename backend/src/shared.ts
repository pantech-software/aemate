import { z } from 'zod';

export const Role = z.enum(['ADMIN', 'EMPLOYEE']);
export const UserStatus = z.enum(['ACTIVE', 'DISABLED']);
export const AttendanceStatus = z.enum(['PRESENT', 'ABSENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY', 'ON_LEAVE', 'INCOMPLETE']);
export const PunchType = z.enum(['PUNCH_IN', 'PUNCH_OUT']);
const normalizeEmployeeId = (value: unknown) => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toUpperCase()
  : value;
export const employeeIdSchema = z.preprocess(normalizeEmployeeId, z.string().regex(/^[A-Z]{2,10}[0-9]{1,10}$/, 'Employee ID must look like AE100'));
export const coordinatesSchema = z.object({ latitude: z.number().finite().gte(-90).lte(90), longitude: z.number().finite().gte(-180).lte(180), accuracy: z.number().positive().finite(), device: z.enum(['mobile', 'desktop']).optional() });
export const loginSchema = z.object({ loginId: z.string().trim().min(1).max(80), password: z.string().min(1).max(200) });
export const employeeLoginSchema = z.object({ loginId: employeeIdSchema, password: z.string().min(1).max(200) });
// Strength rules (length, not equal to login ID) are enforced by passwordProblem() in security.ts.
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
export const employeeCreateSchema = z.object({ employeeId: employeeIdSchema, name: z.string().trim().min(2).max(120), email: z.string().email().optional().or(z.literal('')), phone: z.string().trim().max(40).optional(), department: z.string().trim().max(100).optional(), designation: z.string().trim().max(100).optional(), joiningDate: z.coerce.date().optional(), officeId: z.string().optional(), shiftId: z.string().optional() });
export const officeSchema = z.object({ name: z.string().trim().min(2).max(120), locationLabel: z.string().trim().min(1).max(200), latitude: z.number().finite().gte(-90).lte(90), longitude: z.number().finite().gte(-180).lte(180), radiusMeters: z.number().int().min(20).max(10000), maxGpsAccuracyMeters: z.number().positive().finite().max(1000), laptopMaxGpsAccuracyMeters: z.number().positive().finite().max(5000).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE') });
export const shiftSchema = z.object({ name: z.string().trim().min(2).max(80), startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), gracePeriodMinutes: z.number().int().min(0).max(240), minimumWorkingMinutes: z.number().int().min(1).max(1440) });
export const leaveSchema = z.object({ employeeId: employeeIdSchema, leaveType: z.enum(['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER']), usePaidLeave: z.boolean().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().max(500).optional(), status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING') }).superRefine((value, ctx) => { if (value.endDate < value.startDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'End date must be on or after start date' }); });
export const employeeLeaveRequestSchema = z.object({ leaveType: z.enum(['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER']), usePaidLeave: z.boolean().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().max(500).optional() }).superRefine((value, ctx) => { if (value.endDate < value.startDate) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'End date must be on or after start date' }); });
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD');
export const eodReportSchema = z.object({ reportDate: dateOnly, title: z.string().trim().max(160).optional().default(''), reportContent: z.string().max(50000), status: z.enum(['DRAFT', 'SUBMITTED']).default('DRAFT') });
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
export const holidaySchema = z.object({ title: z.string().trim().min(1).max(160), description: z.string().trim().max(2000).optional().default(''), startDate: dateOnly, endDate: dateOnly, officeIds: z.array(objectId).max(100).default([]), departments: z.array(z.string().trim().min(1).max(100)).max(100).default([]), status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).default('ACTIVE') });
export const announcementCreateSchema = z.object({ title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(10000), publishAt: z.coerce.date().optional(), expiresAt: z.coerce.date().optional(), targetRoles: z.array(z.literal('EMPLOYEE')).default(['EMPLOYEE']), officeIds: z.array(objectId).max(100).default([]), departments: z.array(z.string().trim().min(1).max(100)).max(100).default([]), status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT') });
export const holidayPatchSchema = z.object({ title: z.string().trim().min(1).max(160).optional(), description: z.string().trim().max(2000).optional(), startDate: dateOnly.optional(), endDate: dateOnly.optional(), officeIds: z.array(objectId).max(100).optional(), departments: z.array(z.string().trim().min(1).max(100)).max(100).optional(), status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional() });
export const announcementPatchSchema = z.object({ title: z.string().trim().min(1).max(160).optional(), body: z.string().trim().min(1).max(10000).optional(), publishAt: z.coerce.date().optional(), expiresAt: z.coerce.date().optional(), targetRoles: z.array(z.literal('EMPLOYEE')).optional(), officeIds: z.array(objectId).max(100).optional(), departments: z.array(z.string().trim().min(1).max(100)).optional() });
export type Role = z.infer<typeof Role>;
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;
export type PunchType = z.infer<typeof PunchType>;
