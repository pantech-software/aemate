import mongoose, { Schema } from 'mongoose';
import { clearAuthCache } from './authCache.js';
import { clearEmployeeCache } from './employeeCache.js';

const base = { timestamps: true, versionKey: false as const };
// Any change to a user (status, password, role, deletion) clears the remembered sign-in checks at once.
const userSchema = new Schema({ loginId: { type: String, unique: true, index: true, required: true }, passwordHash: { type: String, required: true }, role: { type: String, enum: ['SUPER_ADMIN','ADMIN','EMPLOYEE'], required: true }, employeeId: { type: String, unique: true, sparse: true }, status: { type: String, enum: ['ACTIVE','DISABLED'], default: 'ACTIVE' }, mustChangePassword: { type: Boolean, default: true }, passwordVersion: { type: Number, default: 2 }, tokenVersion: { type: Number, default: 0 }, lastLoginAt: Date, passwordChangedAt: Date }, base);
userSchema.post(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndReplace'], { query: true, document: false }, () => clearAuthCache());
userSchema.post(['save', 'deleteOne', 'updateOne'], { document: true, query: false }, () => clearAuthCache());
userSchema.post('insertMany', () => clearAuthCache());
export const User = mongoose.model('User', userSchema);
// Any change to an employee clears the remembered employee records at once (see employeeCache.ts).
const employeeSchema = new Schema({ employeeId: { type: String, unique: true, index: true, required: true }, name: { type: String, required: true }, email: String, phone: String, department: String, designation: String, joiningDate: Date, leavingDate: Date, officeId: { type: Schema.Types.ObjectId, ref: 'Office' }, faceVerificationStatus: { type: String, enum: ['NOT_REGISTERED','REGISTERED'], default: 'NOT_REGISTERED' }, status: { type: String, enum: ['ACTIVE','DISABLED'], default: 'ACTIVE' } }, base).index({ status: 1 });
employeeSchema.post(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndReplace'], { query: true, document: false }, () => clearEmployeeCache());
employeeSchema.post(['save', 'deleteOne', 'updateOne'], { document: true, query: false }, () => clearEmployeeCache());
employeeSchema.post('insertMany', () => clearEmployeeCache());
export const Employee = mongoose.model('Employee', employeeSchema);
export const Office = mongoose.model('Office', new Schema({ name: { type: String, required: true }, locationLabel: { type: String, required: true }, latitude: { type: Number, required: true }, longitude: { type: Number, required: true }, radiusMeters: { type: Number, required: true }, maxGpsAccuracyMeters: { type: Number, required: true, default: 100 }, laptopMaxGpsAccuracyMeters: { type: Number, default: 500 }, networkIps: { type: [String], default: [] }, status: { type: String, enum: ['ACTIVE','INACTIVE'], default: 'ACTIVE' } }, base));
export const Attendance = mongoose.model('Attendance', new Schema({ employeeId: { type: String, required: true }, date: { type: String, required: true }, punchIn: Schema.Types.Mixed, punchOut: Schema.Types.Mixed, totalWorkingMinutes: Number, status: { type: String, enum: ['PRESENT','ABSENT','LATE','EARLY_LEAVE','HALF_DAY','ON_LEAVE','INCOMPLETE'] }, manuallyAdjusted: { type: Boolean, default: false }, statusOverridden: { type: Boolean, default: false }, lastAdjustedBy: String, lastAdjustedAt: Date }, base).index({ employeeId: 1, date: 1 }, { unique: true }).index({ date: 1, status: 1 }));
export const Leave = mongoose.model('Leave', new Schema({ employeeId: { type: String, required: true, index: true }, employeeName: { type: String, required: true }, leaveType: { type: String, enum: ['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'], required: true }, startDate: { type: String, required: true }, endDate: { type: String, required: true }, days: { type: Number, required: true }, reason: String, usePaidLeave: Boolean, status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' } }, base).index({ startDate: 1, endDate: 1 }).index({ employeeId: 1, status: 1, startDate: 1 }).index({ status: 1 }));
export const AttendanceEvent = mongoose.model('AttendanceEvent', new Schema({ employeeId: String, type: { type: String, enum: ['PUNCH_IN','PUNCH_OUT'] }, timestamp: Date, payload: Schema.Types.Mixed, verificationId: String }, base).index({ employeeId: 1, timestamp: -1 }));
export const LocationEvent = mongoose.model('LocationEvent', new Schema({ employeeId: { type: String, required: true, index: true }, timestamp: { type: Date, default: Date.now }, latitude: Number, longitude: Number, accuracy: Number, distanceFromOffice: Number, locationVerified: Boolean, officeId: Schema.Types.ObjectId, source: { type: String, enum: ['LOCATION_CHECK','PUNCH_IN','PUNCH_OUT'], required: true } }, base));
export const AuditLog = mongoose.model('AuditLog', new Schema({ actor: String, actorRole: String, action: String, target: String, ip: String, userAgent: String, metadata: Schema.Types.Mixed, timestamp: { type: Date, default: Date.now } }, { versionKey: false }).index({ timestamp: -1 }));
export const Holiday = mongoose.model('Holiday', new Schema({
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  startDate: { type: String, required: true },
  endDate: { type: String, required: true },
  officeIds: [{ type: Schema.Types.ObjectId, ref: 'Office' }],
  departments: [{ type: String, trim: true }],
  status: { type: String, enum: ['ACTIVE', 'INACTIVE', 'ARCHIVED'], default: 'ACTIVE' },
  createdBy: String,
  updatedBy: String
}, base).index({ status: 1, startDate: 1, endDate: 1 }).index({ officeIds: 1 }).index({ departments: 1 }));
export const Announcement = mongoose.model('Announcement', new Schema({
  title: { type: String, required: true, trim: true },
  body: { type: String, required: true },
  status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED', 'EXPIRED'], default: 'DRAFT' },
  publishAt: Date,
  expiresAt: Date,
  targetRoles: [{ type: String, enum: ['EMPLOYEE'] }],
  officeIds: [{ type: Schema.Types.ObjectId, ref: 'Office' }],
  departments: [{ type: String, trim: true }],
  createdBy: String,
  updatedBy: String,
  publishedBy: String,
  archivedBy: String,
  // When the phone notification for this announcement was sent (it is sent once), and what it reached.
  pushSentAt: Date,
  pushStats: { employees: Number, devices: Number, delivered: Number, failed: Number, removed: Number, skipped: String }
}, base).index({ status: 1, publishAt: 1, expiresAt: 1 }).index({ officeIds: 1 }).index({ departments: 1 }));
export const Notification = mongoose.model('Notification', new Schema({
  employeeId: { type: String, required: true },
  type: { type: String, enum: ['ANNOUNCEMENT'], required: true },
  announcementId: { type: Schema.Types.ObjectId, ref: 'Announcement', required: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  readAt: Date
}, base).index({ employeeId: 1, createdAt: -1 }).index({ employeeId: 1, announcementId: 1 }, { unique: true }));
export const EodReport = mongoose.model('EodReport', new Schema({
  employeeId: { type: String, required: true, index: true },
  employeeName: { type: String, required: true },
  reportDate: { type: String, required: true },
  title: { type: String, default: '' },
  reportContent: { type: String, required: true },
  status: { type: String, enum: ['DRAFT', 'SUBMITTED'], default: 'DRAFT', index: true },
  submittedAt: Date,
  // Last change after the report was submitted (same-day edit by the employee, or by an admin).
  editedAt: Date,
  editedBy: String,
  source: { type: String, enum: ['portal', 'whatsapp_migration'], default: 'portal', index: true },
  sourceMessageTimestamp: Date,
  sourceSenderName: String,
  sourceMessageId: { type: String, sparse: true, unique: true },
  migrationBatchId: String
}, base).index({ employeeId: 1, reportDate: 1 }, { unique: true }).index({ reportDate: 1, status: 1 }).index({ source: 1, reportDate: 1 }));

const money = { type: Number, min: 0, default: 0 };
export const EmployeeSalaryStructure = mongoose.model('EmployeeSalaryStructure', new Schema({
  employeeId: { type: String, required: true, index: true }, effectiveFrom: { type: String, required: true }, currency: { type: String, required: true, default: 'INR' },
  basicSalary: money, hra: money, otherAllowances: money, bonus: money, overtime: money, otherEarnings: money,
  pf: money, professionalTax: money, tds: money, otherDeductions: money, lopDays: { type: Number, min: 0, default: 0 }, paymentMethod: String, paymentReference: String,
  createdBy: String
}, base).index({ employeeId: 1, effectiveFrom: -1 }));

const payrollComponent = { type: Number, min: 0, default: 0 };
export const PayrollRecord = mongoose.model('PayrollRecord', new Schema({
  employeeId: { type: String, required: true }, period: { type: String, required: true }, currency: { type: String, required: true },
  employeeSnapshot: { name: String, designation: String, department: String }, salarySnapshot: Schema.Types.Mixed,
  basicSalary: payrollComponent, allowances: payrollComponent, bonus: payrollComponent, otherEarnings: payrollComponent, grossEarnings: payrollComponent,
  pf: payrollComponent, professionalTax: payrollComponent, tds: payrollComponent, otherDeductions: payrollComponent, totalDeductions: payrollComponent, netSalary: payrollComponent,
  status: { type: String, enum: ['DRAFT', 'GENERATED', 'APPROVED', 'PUBLISHED'], default: 'GENERATED' }, reviewRequired: { type: Boolean, default: false }, reviewReason: String,
  totalCalendarDays: Number, weeklyOffDays: Number, workingDays: Number, presentDays: Number, absentDays: Number, halfDays: Number, lateMarks: Number, compensatedLateMinutes: Number, uncompensatedLateMinutes: Number, paidLeaveDays: Number, unpaidLeaveDays: Number, holidayDays: Number, incompleteAttendanceDays: Number, lopDays: Number, dailySalary: payrollComponent, lopDeduction: payrollComponent,
  attendanceSnapshot: Schema.Types.Mixed, payableDays: Number, salarySlipReference: String, generatedAt: Date, approvedAt: Date, publishedAt: Date, approvedBy: String, publishedBy: String,
  // Employee notification: when the employee was first told about this slip, and when they last saw it in the app.
  employeeNotifiedAt: Date, employeeSeenAt: Date
}, base).index({ employeeId: 1, period: 1 }, { unique: true }).index({ period: 1, status: 1 }));

// A phone or browser that receives notifications for an employee. `key` is the web push endpoint or the Expo push token.
// One device belongs to one employee at a time: signing in as someone else on the same phone moves it.
export const PushDevice = mongoose.model('PushDevice', new Schema({
  employeeId: { type: String, required: true, index: true },
  kind: { type: String, enum: ['web', 'expo'], required: true },
  key: { type: String, required: true, unique: true },
  subscription: Schema.Types.Mixed,
  userAgent: String
}, base));

// An offer letter (PDF) an admin shared with an employee. The file is kept in the database (the API host's disk is
// not permanent) and is never loaded unless asked for: `data` is excluded from every query by default.
export const OfferLetter = mongoose.model('OfferLetter', new Schema({
  employeeId: { type: String, required: true },
  // Name at upload time, so the list still makes sense if the employee is later removed.
  employeeName: { type: String, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  fileName: { type: String, required: true, maxlength: 160 },
  contentType: { type: String, required: true, enum: ['application/pdf'] },
  size: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true },
  data: { type: Buffer, required: true, select: false },
  uploadedBy: { type: String, required: true },
  // Employee notification: when they were told, when they first saw it in the app, and when they first downloaded it.
  employeeNotifiedAt: Date,
  employeeSeenAt: Date,
  employeeDownloadedAt: Date,
  pushStats: { devices: Number, delivered: Number, failed: Number, removed: Number }
}, base).index({ employeeId: 1, createdAt: -1 }).index({ createdAt: -1 }));

// An admin's correction to an employee's paid leave balance (e.g. days built up before this system), added in `month`
// and carried forward like earned days. Negative values remove days.
export const PaidLeaveAdjustment = mongoose.model('PaidLeaveAdjustment', new Schema({
  employeeId: { type: String, required: true },
  month: { type: String, required: true },
  days: { type: Number, required: true },
  reason: { type: String, required: true, trim: true },
  createdBy: String
}, base).index({ employeeId: 1, month: 1 }));
