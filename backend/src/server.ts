import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { connectDatabase } from './db.js';
import { env } from './config/env.js';
import { Announcement, Attendance, Holiday, Office, User } from './models.js';
import { hashPassword } from './security.js';
import crypto from 'node:crypto';
import routes from './routes.js';
import { mountRateLimiters } from './rateLimits.js';
import { pinoHttp } from 'pino-http';
import { startAnnouncementPushTimer } from './services/push.js';

// Older builds created a compound index on two array fields, which MongoDB rejects
// on every insert ("cannot index parallel arrays"). Remove it if it is still there.
async function dropParallelArrayIndexes() {
  for (const model of [Holiday, Announcement]) {
    try { await model.collection.dropIndex('officeIds_1_departments_1'); console.log(`Removed invalid index from ${model.collection.collectionName}`); }
    catch (error: any) { if (error?.codeName !== 'IndexNotFound' && error?.code !== 27 && error?.codeName !== 'NamespaceNotFound' && error?.code !== 26) console.warn('Could not check indexes:', error?.message); }
  }
}

// One attendance record per employee per day is what stops a double tap or a second device from creating two
// punches; it relies on a unique index that MongoDB builds in the background at start-up. If duplicate rows
// already exist the build fails silently, so check for it and say so loudly in the logs.
async function checkAttendanceUniqueIndex() {
  try { await Attendance.init(); } catch (error: any) { console.error('[ATTENDANCE_INDEX_BUILD_FAILED]', error?.message); }
  const indexes: any[] = await Attendance.collection.indexes().catch(() => []);
  if (!indexes.some(index => index.unique && index.key?.employeeId === 1 && index.key?.date === 1)) {
    console.error('[ATTENDANCE_UNIQUE_INDEX_MISSING] The unique (employeeId, date) index on attendances is missing, so duplicate same-day punches are possible. Remove duplicate attendance rows and restart the API.');
  }
}

async function ensureSingleAdmin() {
  const admin = await User.findOne({ role: 'ADMIN' });
  if (!admin) {
    const configured = env.ADMIN_PASSWORD;
    // In production, never create an admin nobody can sign in to.
    if (!configured && env.NODE_ENV === 'production') throw new Error('No admin account exists. Set ADMIN_PASSWORD for the first start so the admin can sign in.');
    await User.create({ loginId: env.ADMIN_LOGIN_ID, passwordHash: await hashPassword(configured ?? crypto.randomUUID()), role: 'ADMIN', status: 'ACTIVE', mustChangePassword: false });
    if (!configured) console.warn('Admin account created with a random password because ADMIN_PASSWORD is not set. Set ADMIN_PASSWORD and recreate the admin, or reset it in the database.');
  } else if (admin.loginId !== env.ADMIN_LOGIN_ID) {
    throw new Error('Admin invariant violated: configured admin login does not match the existing admin account');
  }
  if (env.NODE_ENV === 'production' && env.ADMIN_PASSWORD && env.ADMIN_PASSWORD === env.ADMIN_LOGIN_ID) console.warn('WARNING: ADMIN_PASSWORD equals the admin login ID. Change the admin password from the app and remove ADMIN_PASSWORD from the server settings.');
  const extraAdmins = await User.countDocuments({ role: 'ADMIN' });
  if (extraAdmins > 1) throw new Error('Admin invariant violated: more than one admin account exists');
}

async function ensureEmployeePasswords() {
  const legacyUsers = await User.find({ role: 'EMPLOYEE', passwordVersion: { $exists: false } });
  for (const user of legacyUsers) {
    const initialPassword = user.employeeId || user.loginId;
    await User.updateOne({ _id: user._id }, { passwordHash: await hashPassword(initialPassword), mustChangePassword: true, passwordVersion: 2 });
  }
  if (legacyUsers.length) console.log(`Migrated ${legacyUsers.length} employee login(s). Initial password is the employee ID.`);
}

async function ensureDefaultOffice() {
  const activeOffice = await Office.findOne({ status: 'ACTIVE' });
  if (activeOffice) return;
  if (env.OFFICE_DEFAULT_LATITUDE === undefined || env.OFFICE_DEFAULT_LONGITUDE === undefined) {
    console.log('No active office configured. An admin must capture and save the real office GPS location.');
    return;
  }
  await Office.create({
    name: 'Default office',
    locationLabel: 'Configured office',
    latitude: env.OFFICE_DEFAULT_LATITUDE,
    longitude: env.OFFICE_DEFAULT_LONGITUDE,
    radiusMeters: Math.max(env.OFFICE_DEFAULT_RADIUS_METERS, 20),
    maxGpsAccuracyMeters: env.MAX_GPS_ACCURACY_METERS,
    status: 'ACTIVE'
  });
  console.log('Created the default office from OFFICE_DEFAULT_LATITUDE/LONGITUDE. Verify these coordinates in Admin > Office location.');
}

// Readiness. On a cold start (deploy, crash restart, or a free instance waking from sleep) the port opens at
// once, so the host routes the waiting request to this process straight away, while the database connects
// and the start-up checks run. API requests that arrive meanwhile wait here for up to STARTUP_WAIT_MS, then
// get a 503 the web app retries. In tests no start-up runs, so the API is ready from the start.
const STARTUP_WAIT_MS = 30_000;
let ready = process.env.NODE_ENV === 'test';
const readyWaiters = new Set<() => void>();
function markReady() { ready = true; for (const wake of readyWaiters) wake(); readyWaiters.clear(); }
function waitUntilReady(timeoutMs: number) {
  return new Promise<boolean>(resolve => {
    if (ready) return resolve(true);
    const wake = () => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => { readyWaiters.delete(wake); resolve(false); }, timeoutMs);
    readyWaiters.add(wake);
  });
}

const app = express();
app.disable('x-powered-by');
// The API runs behind a reverse proxy in deployment. Trust only the explicitly
// configured number of hops so express-rate-limit can resolve the client IP
// without trusting arbitrary forwarded headers from a direct client.
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(helmet());
// Request IDs and access logs (no bodies, passwords or tokens are logged).
app.use((req, res, next) => { const id = String(req.headers['x-request-id'] || crypto.randomUUID()).slice(0, 64); (req as any).id = id; res.setHeader('x-request-id', id); next(); });
if (env.NODE_ENV !== 'test') app.use(pinoHttp({
  genReqId: req => (req as any).id,
  autoLogging: { ignore: req => req.url === '/health' },
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  serializers: { req: req => ({ id: req.id, method: req.method, url: req.url }), res: res => ({ statusCode: res.statusCode }) }
}));
const allowedOrigins = env.WEB_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean);
const isVercelAppOrigin = (origin: string) => /^https:\/\/aemate(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin);
const isLocalNetworkOrigin = (origin: string) => env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i.test(origin);
app.use(cors({ origin: (requestOrigin, callback) => { if (!requestOrigin || allowedOrigins.includes(requestOrigin) || isVercelAppOrigin(requestOrigin) || isLocalNetworkOrigin(requestOrigin)) return callback(null, true); return callback(Object.assign(new Error('Origin not allowed'), { status: 403 })); }, credentials: true }));
app.use(express.json({ limit: '1mb' }));

// Separate buckets for sign-in (failed attempts only), token refresh, password
// change and general API traffic. See rateLimits.ts for limits and keying.
mountRateLimiters(app);
// 200 only once start-up has finished and the database is connected. The web app calls this to wake the
// server before a sign-in or punch; Render's health check and uptime monitors can use it too.
app.get('/health', (_req, res) => {
  const database = mongoose.connection.readyState === 1 ? 'up' : 'down';
  const status = !ready ? 'starting' : database === 'up' ? 'ok' : 'degraded';
  res.setHeader('cache-control', 'no-store');
  if (status !== 'ok') res.setHeader('retry-after', '3');
  res.status(status === 'ok' ? 200 : 503).json({ status, service: 'ae-global-api', database });
});
app.use('/api', (_req, res, next) => {
  if (ready) return next();
  void waitUntilReady(STARTUP_WAIT_MS).then(isReady => {
    if (isReady) return next();
    res.setHeader('retry-after', '5');
    res.status(503).json({ error: 'The server is starting. Please try again in a few seconds.', code: 'SERVER_STARTING' });
  });
});
app.use('/api', routes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((error: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = (req as any).id || crypto.randomUUID();
  let status = Number(error?.status) || 500;
  let message: string = error?.message || 'Internal server error';
  let details = error?.details;
  if (error instanceof ZodError) { status = 400; message = 'Some of the information provided is invalid.'; details = error.flatten(); }
  else if (error?.name === 'CastError') { status = 400; message = 'Invalid identifier.'; }
  else if (error?.name === 'ValidationError') { status = 400; message = Object.values(error.errors ?? {}).map((item: any) => item?.message).filter(Boolean).join(' ') || 'Some of the information provided is invalid.'; }
  else if (error?.code === 11000) { status = 409; message = 'A record with these details already exists.'; }
  else if (error?.type === 'entity.parse.failed') { status = 400; message = 'Request body is not valid JSON.'; }
  else if (error?.type === 'entity.too.large') { status = 413; message = 'Request is too large.'; }
  if (status >= 500) console.error('[API_ERROR]', JSON.stringify({ requestId, method: req.method, path: req.originalUrl, status, code: error?.code, message: error?.message, stack: error?.stack }));
  res.setHeader('x-request-id', requestId);
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : message, ...(error?.code && typeof error.code === 'string' ? { code: error.code } : {}), ...(details && status < 500 ? { details } : {}), requestId });
});

if (process.env.NODE_ENV !== 'test') {
  const startedAt = Date.now();
  const server = app.listen(env.PORT, () => console.log(`AE Global API listening on ${env.PORT}; starting up`));
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${env.PORT} is already in use. Stop the existing AE Global API process or choose another PORT.`);
    } else {
      console.error('AE Global API failed to start:', error);
    }
    process.exit(1);
  });
  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down gracefully`);
    server.close(() => { void mongoose.disconnect().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  connectDatabase().then(dropParallelArrayIndexes).then(ensureSingleAdmin).then(ensureEmployeePasswords).then(ensureDefaultOffice).then(() => {
    markReady();
    console.log(`AE Global API ready in ${Date.now() - startedAt} ms`);
    startAnnouncementPushTimer();
    void checkAttendanceUniqueIndex();
  }).catch((error) => { console.error('AE Global API start-up failed:', error); process.exit(1); });
}
export default app;
