// Phone notifications for announcements.
//
// Two kinds of device receive them:
//  - "web":  the installed web app / browser, via the Web Push standard (VAPID keys)
//  - "expo": the AE Global mobile app, via Expo's push service
// An announcement is pushed once, when it becomes visible (published now, or its scheduled time arrives).
import webpush from 'web-push';
import { env } from '../config/env.js';
import { Announcement, AuditLog, Employee, OfferLetter, PushDevice } from '../models.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
// Announcements that went live longer ago than this are not pushed (e.g. old ones when push is first switched on).
const MAX_PUSH_DELAY_MS = 6 * 60 * 60 * 1000;

const vapidSubject = () => env.VAPID_SUBJECT ?? (env.WEB_ORIGIN.split(',').map(origin => origin.trim()).find(origin => origin.startsWith('https://')) || 'mailto:admin@localhost');
let webPushConfigured = false;
if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
  try { webpush.setVapidDetails(vapidSubject(), env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY); webPushConfigured = true; }
  catch (error) { console.error('Web push is off: VAPID keys are invalid.', (error as Error).message); }
}

/** Public key the browser needs to subscribe, or null when web push is not set up on this server. */
export const webPushPublicKey = () => webPushConfigured ? env.VAPID_PUBLIC_KEY! : null;

export type PushMessage = { title: string; body: string; url: string; tag?: string };
/** Outcome of one push: delivered to the push service, failed, and devices removed because they no longer exist. */
export type PushResult = { devices: number; delivered: number; failed: number; removed: number };
const emptyResult = (): PushResult => ({ devices: 0, delivered: 0, failed: 0, removed: 0 });

async function sendWeb(devices: any[], message: PushMessage): Promise<PushResult> {
  const result = { ...emptyResult(), devices: devices.length };
  if (!devices.length) return result;
  if (!webPushConfigured) { result.failed = devices.length; return result; }
  const payload = JSON.stringify(message);
  await Promise.all(devices.map(async device => {
    try {
      await webpush.sendNotification(device.subscription, payload, { TTL: 24 * 60 * 60, urgency: 'high', topic: message.tag?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined });
      result.delivered++;
    } catch (error: any) {
      // 404/410: the browser dropped this subscription (app uninstalled, permission removed).
      if (error?.statusCode === 404 || error?.statusCode === 410) { await PushDevice.deleteOne({ _id: device._id }); result.removed++; }
      else { result.failed++; console.warn('Web push failed', error?.statusCode ?? '', String(error?.body ?? error?.message).slice(0, 200)); }
    }
  }));
  return result;
}

async function sendExpo(devices: any[], message: PushMessage): Promise<PushResult> {
  const result = { ...emptyResult(), devices: devices.length };
  for (let i = 0; i < devices.length; i += 100) {
    const batch = devices.slice(i, i + 100);
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}) },
        body: JSON.stringify(batch.map(device => ({ to: device.key, title: message.title, body: message.body, data: { url: message.url }, sound: 'default', channelId: 'announcements', priority: 'high' })))
      });
      const body: any = await response.json().catch(() => ({}));
      const tickets: any[] = Array.isArray(body?.data) ? body.data : [];
      await Promise.all(batch.map(async (device, index) => {
        const ticket = tickets[index];
        if (ticket?.status === 'ok') result.delivered++;
        else if (ticket?.details?.error === 'DeviceNotRegistered') { await PushDevice.deleteOne({ _id: device._id }); result.removed++; }
        else { result.failed++; if (ticket?.message) console.warn('Expo push failed', ticket.message); }
      }));
      if (!response.ok && !tickets.length) console.warn('Expo push request failed', response.status, JSON.stringify(body).slice(0, 300));
    } catch (error) { result.failed += batch.length; console.warn('Expo push request failed', (error as Error).message); }
  }
  return result;
}

/** Sends a notification to every registered device of these employees. */
export async function pushToEmployees(employeeIds: string[], message: PushMessage): Promise<PushResult> {
  if (!employeeIds.length) return emptyResult();
  const devices = await PushDevice.find({ employeeId: { $in: employeeIds } }).lean();
  const [web, expo] = await Promise.all([sendWeb(devices.filter(device => device.kind === 'web'), message), sendExpo(devices.filter(device => device.kind === 'expo'), message)]);
  return { devices: web.devices + expo.devices, delivered: web.delivered + expo.delivered, failed: web.failed + expo.failed, removed: web.removed + expo.removed };
}

/** Active employees an announcement is shown to (same targeting as the employee announcement list). */
async function audience(announcement: any) {
  if (announcement.targetRoles?.length && !announcement.targetRoles.includes('EMPLOYEE')) return [];
  const filter: any = { status: 'ACTIVE' };
  if (announcement.officeIds?.length) filter.officeId = { $in: announcement.officeIds };
  if (announcement.departments?.length) filter.department = { $in: announcement.departments };
  return (await Employee.find(filter).select('employeeId').lean()).map(employee => employee.employeeId);
}

const preview = (text: string) => { const clean = text.replace(/\s+/g, ' ').trim(); return clean.length > 180 ? `${clean.slice(0, 177)}…` : clean; };

/**
 * Pushes every announcement that has become visible and was not pushed yet. Each one is claimed atomically
 * (pushSentAt), so it is sent once even if this runs from a publish request and the timer at the same moment.
 */
export async function sendDueAnnouncementPushes(now = new Date()) {
  const due = await Announcement.find({ status: 'PUBLISHED', pushSentAt: { $exists: false }, $and: [{ $or: [{ publishAt: { $exists: false } }, { publishAt: null }, { publishAt: { $lte: now } }] }, { $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] }] }).select('_id').lean();
  for (const { _id } of due) {
    const announcement: any = await Announcement.findOneAndUpdate({ _id, pushSentAt: { $exists: false } }, { $set: { pushSentAt: now } }, { new: true }).lean();
    if (!announcement) continue;
    const wentLiveAt = new Date(announcement.publishAt ?? announcement.updatedAt ?? announcement.createdAt).getTime();
    if (now.getTime() - wentLiveAt > MAX_PUSH_DELAY_MS) {
      await Announcement.updateOne({ _id }, { $set: { pushStats: { employees: 0, devices: 0, delivered: 0, failed: 0, removed: 0, skipped: 'TOO_OLD' } } });
      continue;
    }
    try {
      const employeeIds = await audience(announcement);
      const result = await pushToEmployees(employeeIds, { title: announcement.title, body: preview(announcement.body), url: `/?announcement=${announcement._id}#employee-announcements`, tag: `announcement-${announcement._id}` });
      const stats = { employees: employeeIds.length, ...result };
      await Announcement.updateOne({ _id }, { $set: { pushStats: stats } });
      await AuditLog.create({ actor: 'system', actorRole: 'SYSTEM', action: 'ANNOUNCEMENT_PUSHED', target: String(_id), metadata: stats });
      console.log(`Announcement ${_id} pushed: ${result.delivered}/${result.devices} device(s) of ${employeeIds.length} employee(s), ${result.failed} failed, ${result.removed} removed`);
    } catch (error) {
      // Release the claim so the next check tries again (e.g. the database was briefly unreachable).
      await Announcement.updateOne({ _id }, { $unset: { pushSentAt: 1 } }).catch(() => undefined);
      throw error;
    }
  }
}

let timer: NodeJS.Timeout | undefined;
/** For admins: how many active employees can be reached, and on how many devices. */
export async function pushReach() {
  const [employees, allDevices] = await Promise.all([Employee.find({ status: 'ACTIVE' }).select('employeeId').lean(), PushDevice.find().select('employeeId kind').lean()]);
  const active = employees.map(employee => employee.employeeId);
  const activeIds = new Set(active);
  const devices = allDevices.filter(device => activeIds.has(device.employeeId));
  return { webPushConfigured, activeEmployees: active.length, employeesReachable: new Set(devices.map(device => device.employeeId)).size, devices: devices.length, webDevices: devices.filter(device => device.kind === 'web').length, appDevices: devices.filter(device => device.kind === 'expo').length };
}

/** Checks every minute for scheduled announcements whose time has come. */
export function startAnnouncementPushTimer() {
  if (timer) return;
  const run = () => void sendDueAnnouncementPushes().catch(error => console.warn('Announcement push check failed', (error as Error).message));
  run();
  timer = setInterval(run, 60_000);
  timer.unref();
}

const slipMonth = (period: string) => {
  const [year, month] = String(period || '').split('-').map(Number);
  return year && month ? `${new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${year}` : 'this month';
};

/** The phone/browser notification for a published salary slip. No amounts: it can show on a lock screen. */
export function salarySlipMessage(record: { _id: unknown; period: string }, updated: boolean): PushMessage {
  const month = slipMonth(record.period);
  return updated
    ? { title: 'Salary slip updated', body: `Your salary slip for ${month} has been corrected. Tap to view the latest version.`, url: '/#salary-slips', tag: `payslip-${record._id}` }
    : { title: 'Salary slip ready', body: `Your salary slip for ${month} is ready. Tap to view or download it.`, url: '/#salary-slips', tag: `payslip-${record._id}` };
}

/**
 * Tells an employee their salary slip has been published. Runs after the
 * publish has been saved and never fails it: delivery is recorded in the audit
 * log, and a failure is logged.
 */
export async function notifySalarySlipPublished(record: { _id: unknown; employeeId: string; period: string }, updated: boolean) {
  try {
    const result = await pushToEmployees([record.employeeId], salarySlipMessage(record, updated));
    await AuditLog.create({ actor: 'system', actorRole: 'SYSTEM', action: 'SALARY_SLIP_PUSHED', target: record.employeeId, metadata: { payrollId: String(record._id), period: record.period, updated, ...result } });
    return result;
  } catch (error) {
    console.error('[SALARY_SLIP_PUSH_FAILED]', { payrollId: String(record._id), message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

/** The phone/browser notification for a shared offer letter. Says nothing about the offer itself: it can show on a lock screen. */
export function offerLetterMessage(letter: { _id: unknown; title: string }): PushMessage {
  return { title: 'Offer letter received', body: `${letter.title} has been shared with you. Tap to view or download it.`, url: '/#offer-letters', tag: `offer-letter-${letter._id}` };
}

/**
 * Tells an employee an offer letter has been shared with them. Runs after the upload has been saved and never
 * fails it: the delivery result is stored on the letter and in the audit log, and a failure is logged.
 */
export async function notifyOfferLetterShared(letter: { _id: unknown; employeeId: string; title: string }) {
  try {
    const result = await pushToEmployees([letter.employeeId], offerLetterMessage(letter));
    await Promise.all([
      OfferLetter.updateOne({ _id: letter._id }, { $set: { pushStats: result } }),
      AuditLog.create({ actor: 'system', actorRole: 'SYSTEM', action: 'OFFER_LETTER_PUSHED', target: letter.employeeId, metadata: { offerLetterId: String(letter._id), ...result } })
    ]);
    return result;
  } catch (error) {
    console.error('[OFFER_LETTER_PUSH_FAILED]', { offerLetterId: String(letter._id), message: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}
