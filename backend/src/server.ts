import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { connectDatabase } from './db.js';
import { env } from './config/env.js';
import { Office, User } from './models.js';
import { hashPassword } from './security.js';
import crypto from 'node:crypto';
import routes from './routes.js';
import { mountRateLimiters } from './rateLimits.js';

async function ensureSingleAdmin() {
  const admin = await User.findOne({ role: 'ADMIN' });
  if (!admin) {
    await User.create({ loginId: env.ADMIN_LOGIN_ID, passwordHash: await hashPassword(env.ADMIN_PASSWORD ?? crypto.randomUUID()), role: 'ADMIN', status: 'ACTIVE', mustChangePassword: false });
  } else if (admin.loginId !== env.ADMIN_LOGIN_ID) {
    throw new Error('Admin invariant violated: configured admin login does not match the existing admin account');
  }
  const extraAdmins = await User.countDocuments({ role: 'ADMIN' });
  if (extraAdmins > 1) throw new Error('Admin invariant violated: more than one admin account exists');
}

async function ensureEmployeePasswords() {
  const legacyUsers = await User.find({ role: 'EMPLOYEE', passwordVersion: { $exists: false } });
  for (const user of legacyUsers) {
    const initialPassword = user.employeeId || user.loginId;
    await User.updateOne({ _id: user._id }, { passwordHash: await hashPassword(initialPassword), mustChangePassword: true, passwordVersion: 2 });
  }
  if (legacyUsers.length) console.log(`Migrated ${legacyUsers.length} employee login(s). Initial password is the employee ID; change it after signing in.`);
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

const app = express();
app.disable('x-powered-by');
// The API runs behind a reverse proxy in deployment. Trust only the explicitly
// configured number of hops so express-rate-limit can resolve the client IP
// without trusting arbitrary forwarded headers from a direct client.
app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use(helmet());
const allowedOrigins = env.WEB_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean);
const isVercelAppOrigin = (origin: string) => /^https:\/\/aemate(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin);
const isLocalNetworkOrigin = (origin: string) => env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i.test(origin);
app.use(cors({ origin: (requestOrigin, callback) => { if (!requestOrigin || allowedOrigins.includes(requestOrigin) || isVercelAppOrigin(requestOrigin) || isLocalNetworkOrigin(requestOrigin)) return callback(null, true); return callback(new Error('Origin not allowed by WEB_ORIGIN')); }, credentials: true }));
app.use(express.json({ limit: '1mb' }));
// Separate buckets for sign-in (failed attempts only), token refresh, password
// change and general API traffic. See rateLimits.ts for limits and keying.
mountRateLimiters(app);
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'ae-global-api' }));
app.use('/api', routes);
app.use((error: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = crypto.randomUUID();
  const status = Number(error?.status) || (error?.code === 11000 ? 409 : 500);
  console.error('[API_ERROR]', JSON.stringify({ requestId, method: req.method, path: req.originalUrl, status, code: error?.code, message: error?.message, details: error?.details, stack: error?.stack }));
  res.setHeader('x-request-id', requestId);
  res.status(status).json({ error: status === 500 ? 'Internal server error' : (error.code ?? error.message), ...(error.details ? { details: error.details } : {}), requestId });
});

if (process.env.NODE_ENV !== 'test') {
  connectDatabase().then(ensureSingleAdmin).then(ensureEmployeePasswords).then(ensureDefaultOffice).then(() => {
    const server = app.listen(env.PORT, () => console.log(`AE Global API listening on ${env.PORT}`));
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`Port ${env.PORT} is already in use. Stop the existing AE Global API process or choose another PORT.`);
      } else {
        console.error('AE Global API failed to start:', error);
      }
      process.exit(1);
    });
  }).catch((error) => { console.error(error); process.exit(1); });
}
export default app;
