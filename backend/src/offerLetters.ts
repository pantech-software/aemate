// Offer letters: an admin uploads a PDF for an employee, the employee is notified (phone + bell) and can
// view or download it. Employees only ever see their own letters.
import crypto from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { Employee, OfferLetter } from './models.js';
import { audit, auditInBackground, requireAdmin, requireAuth, requireEmployee } from './middleware.js';
import { notifyOfferLetterShared } from './services/push.js';

export const OFFER_LETTER_MAX_BYTES = 5 * 1024 * 1024;
const MAX_MB = OFFER_LETTER_MAX_BYTES / (1024 * 1024);
const DEFAULT_TITLE = 'Offer letter';
// Fields an employee or admin list shows. The file itself (`data`) is excluded by the schema.
const LIST_FIELDS = 'employeeId employeeName title fileName size uploadedBy employeeNotifiedAt employeeSeenAt employeeDownloadedAt pushStats createdAt';
const EMPLOYEE_FIELDS = 'title fileName size employeeNotifiedAt employeeSeenAt employeeDownloadedAt createdAt';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier.');
const employeeIdParam = (value: unknown) => String(Array.isArray(value) ? value[0] : value ?? '').trim().toUpperCase();
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Header values are sent URI-encoded so names with spaces or non-English letters survive. */
function header(req: Request, name: string) {
  const raw = req.get(name);
  if (!raw) return '';
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** A safe download name: no folders, no control or quoting characters, always ending in .pdf. */
export function cleanFileName(value: string) {
  const base = value.split(/[\\/]/).pop() ?? '';
  const cleaned = base.normalize('NFC').replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const stem = cleaned.replace(/\.pdf$/i, '').slice(0, 150).trim();
  return `${stem || 'offer-letter'}.pdf`;
}

/** Content-Disposition with a plain-ASCII fallback and the exact name for browsers that support it (RFC 6266). */
function disposition(kind: 'inline' | 'attachment', fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** The PDF itself is the request body (Content-Type: application/pdf); express.json() has not touched it. */
function pdfBody(req: Request, res: Response, next: NextFunction) {
  express.raw({ type: () => true, limit: OFFER_LETTER_MAX_BYTES })(req, res, error => {
    if (error?.type === 'entity.too.large') return next(httpError(413, `The file is larger than ${MAX_MB} MB. Compress the PDF and try again.`));
    next(error);
  });
}

/** Real PDF content, not just a .pdf name: the file must start with the PDF signature (after an optional BOM or blank lines). */
export const isPdf = (data: unknown): data is Buffer => {
  if (!Buffer.isBuffer(data) || data.length < 16) return false;
  let start = data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0;
  while (start < 16 && [0x09, 0x0a, 0x0d, 0x20].includes(data[start]!)) start++;
  return data.subarray(start, start + 5).toString('latin1') === '%PDF-';
};

/** The stored bytes as a Buffer, whether the driver handed back a Buffer or a BSON Binary. */
export function fileBytes(data: any): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data?._bsontype === 'Binary' && data.buffer) return Buffer.from(data.buffer.subarray(0, data.position ?? data.buffer.length));
  throw new Error('Stored offer letter file is unreadable');
}

function sendFile(res: Response, letter: { data: unknown; fileName: string }, inline: boolean) {
  const bytes = fileBytes(letter.data);
  res.status(200)
    .type('application/pdf')
    .set('Cache-Control', 'private, no-store')
    .set('Content-Disposition', disposition(inline ? 'inline' : 'attachment', letter.fileName))
    .set('Content-Length', String(bytes.length))
    .send(bytes);
}

const router = Router();

// ---- admin ----------------------------------------------------------------------

router.get('/admin/offer-letters', requireAuth, requireAdmin, async (req, res, next) => { try {
  const employeeId = req.query.employeeId ? employeeIdParam(req.query.employeeId) : undefined;
  res.json(await OfferLetter.find(employeeId ? { employeeId } : {}).select(LIST_FIELDS).sort({ createdAt: -1 }).limit(500).lean());
} catch (e) { next(e); } });

router.post('/admin/employees/:employeeId/offer-letters', requireAuth, requireAdmin, pdfBody, async (req, res, next) => { try {
  const employeeId = employeeIdParam(req.params.employeeId);
  const title = z.string().trim().max(120, 'Title must be 120 characters or fewer.').parse(header(req, 'x-document-title')) || DEFAULT_TITLE;
  const fileName = cleanFileName(header(req, 'x-file-name') || `${title}.pdf`);
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  if (!isPdf(req.body)) return res.status(415).json({ error: 'Only PDF files can be uploaded. Save the offer letter as a PDF and try again.' });
  const employee = await Employee.findOne({ employeeId, status: 'ACTIVE' }).select('employeeId name').lean();
  if (!employee) return res.status(404).json({ error: 'Active employee not found.' });
  const data: Buffer = req.body;
  const letter = await OfferLetter.create({
    employeeId, employeeName: employee.name, title, fileName, contentType: 'application/pdf', size: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex'), data, uploadedBy: req.auth!.loginId, employeeNotifiedAt: new Date()
  });
  await audit(req, 'OFFER_LETTER_UPLOADED', employeeId, { offerLetterId: letter.id, title, fileName, size: data.length, sha256: letter.sha256 });
  const { data: _file, ...saved } = letter.toObject();
  res.status(201).json(saved);
  // After the response: a slow or failing push service never fails or delays the upload.
  void notifyOfferLetterShared({ _id: letter._id, employeeId, title });
} catch (e) { next(e); } });

router.get('/admin/offer-letters/:offerLetterId/file', requireAuth, requireAdmin, async (req, res, next) => { try {
  const id = objectId.parse(req.params.offerLetterId);
  const inline = req.query.inline === '1';
  const letter = await OfferLetter.findById(id).select('+data employeeId fileName');
  if (!letter) return res.status(404).json({ error: 'Offer letter not found.' });
  auditInBackground(req, inline ? 'OFFER_LETTER_PREVIEWED' : 'OFFER_LETTER_DOWNLOADED', letter.employeeId, { offerLetterId: id });
  sendFile(res, letter, inline);
} catch (e) { next(e); } });

router.delete('/admin/offer-letters/:offerLetterId', requireAuth, requireAdmin, async (req, res, next) => { try {
  const id = objectId.parse(req.params.offerLetterId);
  const letter = await OfferLetter.findByIdAndDelete(id).select(LIST_FIELDS + ' sha256').lean();
  if (!letter) return res.status(404).json({ error: 'Offer letter not found.' });
  await audit(req, 'OFFER_LETTER_DELETED', letter.employeeId, { offerLetterId: id, title: letter.title, fileName: letter.fileName, sha256: letter.sha256, uploadedAt: (letter as any).createdAt, seenAt: letter.employeeSeenAt, downloadedAt: letter.employeeDownloadedAt });
  res.json({ ok: true });
} catch (e) { next(e); } });

// ---- employee -------------------------------------------------------------------

router.get('/employee/offer-letters', requireAuth, requireEmployee, async (req, res, next) => { try {
  res.json(await OfferLetter.find({ employeeId: req.auth!.employeeId }).select(EMPLOYEE_FIELDS).sort({ createdAt: -1 }).lean());
} catch (e) { next(e); } });

// The employee has seen these letters (or all of them when no IDs are given): clears them from the notification bell.
router.patch('/employee/offer-letters/seen', requireAuth, requireEmployee, async (req, res, next) => { try {
  const ids = z.array(objectId).max(100).optional().parse(req.body?.offerLetterIds);
  const result = await OfferLetter.updateMany({ employeeId: req.auth!.employeeId, employeeSeenAt: { $exists: false }, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { employeeSeenAt: new Date() } });
  res.json({ updated: result.modifiedCount ?? 0 });
} catch (e) { next(e); } });

router.get('/employee/offer-letters/:offerLetterId/file', requireAuth, requireEmployee, async (req, res, next) => { try {
  const id = objectId.parse(req.params.offerLetterId);
  const letter = await OfferLetter.findOne({ _id: id, employeeId: req.auth!.employeeId }).select('+data employeeId fileName employeeDownloadedAt');
  if (!letter) return res.status(404).json({ error: 'Offer letter not found.' });
  const inline = req.query.inline === '1';
  // Viewing counts as seeing it; downloading also records the first download, so HR can see when the employee saved it.
  // Recorded without making the employee wait; each mark is kept only the first time.
  const now = new Date();
  const marks = [OfferLetter.updateOne({ _id: id, employeeSeenAt: { $exists: false } }, { $set: { employeeSeenAt: now } })];
  if (!inline && !letter.employeeDownloadedAt) marks.push(OfferLetter.updateOne({ _id: id, employeeDownloadedAt: { $exists: false } }, { $set: { employeeDownloadedAt: now } }));
  void Promise.all(marks).catch(error => console.warn('Offer letter view mark failed', (error as Error).message));
  auditInBackground(req, inline ? 'OFFER_LETTER_VIEWED' : 'OFFER_LETTER_DOWNLOADED', letter.employeeId, { offerLetterId: id });
  sendFile(res, letter, inline);
} catch (e) { next(e); } });

export default router;
