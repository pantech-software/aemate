import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(async () => { const { setAuthTestEnv } = await import('./helpers/authTestEnv'); setAuthTestEnv(); });

import mongoose from 'mongoose';
import { Binary } from 'mongodb';
import app from '../src/server.js';
import { signAccessToken } from '../src/security.js';
import { cleanFileName, fileBytes, isPdf, OFFER_LETTER_MAX_BYTES } from '../src/offerLetters.js';
import { offerLetterMessage } from '../src/services/push.js';
import { startServer, type TestServer } from './helpers/http.js';
import { query } from './helpers/query.js';

const User = mongoose.model('User');
const Employee = mongoose.model('Employee');
const OfferLetter = mongoose.model('OfferLetter');
const AuditLog = mongoose.model('AuditLog');
const PushDevice = mongoose.model('PushDevice');

const ADMIN_ID = '65a000000000000000000001';
const EMPLOYEE_USER_ID = '65a000000000000000000002';
const LETTER_ID = '65c000000000000000000001';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n');

let server: TestServer;
let nextIp = 1;
let ip = '';
let audits: any[] = [];
const adminToken = () => signAccessToken({ sub: ADMIN_ID, loginId: 'admin', role: 'ADMIN', tv: 0 });
const employeeToken = () => signAccessToken({ sub: EMPLOYEE_USER_ID, loginId: 'AE0131', role: 'EMPLOYEE', employeeId: 'AE0131', tv: 0 });

async function request(path: string, { method = 'GET', token = adminToken(), body, headers = {} }: { method?: string; token?: string | null; body?: Buffer | string; headers?: Record<string, string> } = {}) {
  const response = await fetch(server.url + path, { method, body, headers: { 'x-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  const bytes = Buffer.from(await response.arrayBuffer());
  let json: any;
  try { json = JSON.parse(bytes.toString('utf8')); } catch { /* binary body */ }
  return { status: response.status, headers: response.headers, bytes, json };
}
const upload = (body: Buffer | string, extra: Record<string, string> = {}, token = adminToken()) => request('/api/admin/employees/ae0131/offer-letters', {
  method: 'POST', token, body, headers: { 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent('Offer Letter – Rupam.pdf'), 'x-document-title': encodeURIComponent('Offer letter'), ...extra }
});

beforeAll(async () => { server = await startServer(app); });
afterAll(async () => { await server.close(); });
beforeEach(() => {
  ip = `198.22.0.${nextIp++}`;
  audits = [];
  vi.spyOn(User, 'findById').mockImplementation(((id: string) => query(id === ADMIN_ID
    ? { _id: ADMIN_ID, loginId: 'admin', role: 'ADMIN', status: 'ACTIVE', tokenVersion: 0 }
    : { _id: EMPLOYEE_USER_ID, loginId: 'AE0131', role: 'EMPLOYEE', employeeId: 'AE0131', status: 'ACTIVE', tokenVersion: 0 })) as any);
  vi.spyOn(AuditLog, 'create').mockImplementation((async (entry: any) => { audits.push(entry); return entry; }) as any);
  vi.spyOn(PushDevice, 'find').mockImplementation((() => query([])) as any);
  vi.spyOn(OfferLetter, 'updateOne').mockImplementation((() => query({ modifiedCount: 1 })) as any);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('uploading an offer letter', () => {
  it('stores the PDF for an active employee, audits it and notifies the employee', async () => {
    vi.spyOn(Employee, 'findOne').mockImplementation((() => query({ employeeId: 'AE0131', name: 'Rupam Das' })) as any);
    const create = vi.spyOn(OfferLetter, 'create').mockImplementation((async (doc: any) => new OfferLetter({ _id: LETTER_ID, ...doc })) as any);
    const result = await upload(PDF);
    expect(result.status).toBe(201);
    const saved = create.mock.calls[0][0] as any;
    expect(saved).toMatchObject({ employeeId: 'AE0131', employeeName: 'Rupam Das', title: 'Offer letter', fileName: 'Offer Letter – Rupam.pdf', size: PDF.length, uploadedBy: 'admin' });
    expect(Buffer.compare(saved.data, PDF)).toBe(0);
    expect(saved.sha256).toMatch(/^[a-f\d]{64}$/);
    expect(saved.employeeNotifiedAt).toBeInstanceOf(Date);
    // The file is never echoed back.
    expect(result.json).not.toHaveProperty('data');
    expect(result.json).toMatchObject({ _id: LETTER_ID, employeeId: 'AE0131', title: 'Offer letter' });
    await vi.waitFor(() => expect(audits.map(entry => entry.action)).toEqual(['OFFER_LETTER_UPLOADED', 'OFFER_LETTER_PUSHED']));
    expect(audits[1].metadata).toMatchObject({ offerLetterId: LETTER_ID, devices: 0, delivered: 0 });
  });

  it('refuses a file that is not a PDF, whatever it is called', async () => {
    const create = vi.spyOn(OfferLetter, 'create');
    const result = await upload(Buffer.from('MZ\x90\x00 not a pdf at all'), { 'x-file-name': 'offer.pdf' });
    expect(result.status).toBe(415);
    expect(result.json.error).toMatch(/Only PDF files/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a file over the size limit with a clear message', async () => {
    const create = vi.spyOn(OfferLetter, 'create');
    const result = await upload(Buffer.concat([PDF, Buffer.alloc(OFFER_LETTER_MAX_BYTES)]));
    expect(result.status).toBe(413);
    expect(result.json.error).toMatch(/larger than 5 MB/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an empty upload', async () => {
    const result = await upload(Buffer.alloc(0));
    expect(result.status).toBe(400);
  });

  it('refuses an employee who is not active', async () => {
    vi.spyOn(Employee, 'findOne').mockImplementation((() => query(null)) as any);
    const create = vi.spyOn(OfferLetter, 'create');
    const result = await upload(PDF);
    expect(result.status).toBe(404);
    expect(create).not.toHaveBeenCalled();
  });

  it('is for admins only', async () => {
    const create = vi.spyOn(OfferLetter, 'create');
    expect((await upload(PDF, {}, employeeToken())).status).toBe(403);
    expect((await request('/api/admin/employees/AE0131/offer-letters', { method: 'POST', token: null, body: PDF, headers: { 'content-type': 'application/pdf' } })).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('employee access', () => {
  it('lists only the signed-in employee’s own letters, without file contents', async () => {
    const find = vi.spyOn(OfferLetter, 'find').mockImplementation((() => query([{ _id: LETTER_ID, title: 'Offer letter' }])) as any);
    const result = await request('/api/employee/offer-letters', { token: employeeToken() });
    expect(result.status).toBe(200);
    expect(find.mock.calls[0][0]).toEqual({ employeeId: 'AE0131' });
  });

  it('downloads the employee’s own letter as the original PDF bytes, stored as BSON binary', async () => {
    const findOne = vi.spyOn(OfferLetter, 'findOne').mockImplementation((() => query({ _id: LETTER_ID, employeeId: 'AE0131', fileName: 'Offer Letter – Rupam.pdf', data: new Binary(PDF) })) as any);
    const result = await request(`/api/employee/offer-letters/${LETTER_ID}/file`, { token: employeeToken() });
    expect(result.status).toBe(200);
    expect(findOne.mock.calls[0][0]).toEqual({ _id: LETTER_ID, employeeId: 'AE0131' });
    expect(result.headers.get('content-type')).toContain('application/pdf');
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(result.headers.get('content-disposition')).toBe(`attachment; filename="Offer Letter _ Rupam.pdf"; filename*=UTF-8''${encodeURIComponent('Offer Letter – Rupam.pdf')}`);
    expect(Buffer.compare(result.bytes, PDF)).toBe(0);
    // First download is recorded for HR.
    await vi.waitFor(() => expect(OfferLetter.updateOne).toHaveBeenCalledWith({ _id: LETTER_ID, employeeDownloadedAt: { $exists: false } }, expect.anything()));
  });

  it('gives no access to another employee’s letter', async () => {
    vi.spyOn(OfferLetter, 'findOne').mockImplementation((() => query(null)) as any);
    const result = await request(`/api/employee/offer-letters/${LETTER_ID}/file`, { token: employeeToken() });
    expect(result.status).toBe(404);
  });

  it('cannot reach the admin list or delete', async () => {
    expect((await request('/api/admin/offer-letters', { token: employeeToken() })).status).toBe(403);
    expect((await request(`/api/admin/offer-letters/${LETTER_ID}`, { method: 'DELETE', token: employeeToken() })).status).toBe(403);
  });

  it('marks letters as seen for this employee only', async () => {
    const update = vi.spyOn(OfferLetter, 'updateMany').mockImplementation((() => query({ modifiedCount: 2 })) as any);
    const result = await request('/api/employee/offer-letters/seen', { method: 'PATCH', token: employeeToken(), body: '{}', headers: { 'content-type': 'application/json' } });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ updated: 2 });
    expect((update.mock.calls[0][0] as any).employeeId).toBe('AE0131');
  });
});

describe('admin delete', () => {
  it('deletes the letter and keeps an audit record of what was removed', async () => {
    vi.spyOn(OfferLetter, 'findByIdAndDelete').mockImplementation((() => query({ _id: LETTER_ID, employeeId: 'AE0131', title: 'Offer letter', fileName: 'offer.pdf', sha256: 'abc' })) as any);
    const result = await request(`/api/admin/offer-letters/${LETTER_ID}`, { method: 'DELETE' });
    expect(result.status).toBe(200);
    expect(audits[0]).toMatchObject({ action: 'OFFER_LETTER_DELETED', target: 'AE0131', metadata: { offerLetterId: LETTER_ID, fileName: 'offer.pdf', sha256: 'abc' } });
  });

  it('rejects a malformed id', async () => {
    expect((await request('/api/admin/offer-letters/not-an-id', { method: 'DELETE' })).status).toBe(400);
  });
});

describe('helpers', () => {
  it('cleans file names', () => {
    expect(cleanFileName('C:\\Users\\hr\\Offer "final".PDF')).toBe('Offer final.pdf');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd.pdf');
    expect(cleanFileName('...')).toBe('offer-letter.pdf');
    expect(cleanFileName('a\u0000b\nc.docx')).toBe('abc.docx.pdf');
  });

  it('recognises PDF content', () => {
    expect(isPdf(PDF)).toBe(true);
    expect(isPdf(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('\n'), PDF]))).toBe(true);
    expect(isPdf(Buffer.from('<html><body>%PDF-1.7 pretending</body></html>'))).toBe(false);
    expect(isPdf(Buffer.from('hello world, not a pdf'))).toBe(false);
  });

  it('reads stored bytes from a Buffer or BSON binary', () => {
    expect(Buffer.compare(fileBytes(PDF), PDF)).toBe(0);
    expect(Buffer.compare(fileBytes(new Binary(PDF)), PDF)).toBe(0);
  });

  it('keeps the lock-screen notification free of offer details', () => {
    const message = offerLetterMessage({ _id: LETTER_ID, title: 'Offer letter' });
    expect(message).toEqual({ title: 'Offer letter received', body: 'Offer letter has been shared with you. Tap to view or download it.', url: '/#offer-letters', tag: `offer-letter-${LETTER_ID}` });
  });
});
