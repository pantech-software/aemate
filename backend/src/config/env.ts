import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Support both `npm run dev` from /backend and workspace commands from the repo root.
// A backend-local .env wins; the repository root .env is the fallback.
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env') });

function normalizeMongoUri(value: unknown) {
  if (typeof value !== 'string') return value;
  let uri = value.trim();
  if ((uri.startsWith('"') && uri.endsWith('"')) || (uri.startsWith("'") && uri.endsWith("'"))) uri = uri.slice(1, -1).trim();
  if (uri.startsWith('MONGODB_URI=')) uri = uri.slice('MONGODB_URI='.length).trim();
  return uri;
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Number of reverse-proxy hops in front of the API. Set to 0 when the API
  // is exposed directly without a proxy.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.preprocess(normalizeMongoUri, z.string().min(1).refine((value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'), { message: 'MONGODB_URI must start with mongodb:// or mongodb+srv://' })),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ADMIN_LOGIN_ID: z.string().default('vospl2098'),
  // Used to bootstrap the single admin account on first startup.
  ADMIN_PASSWORD: z.string().optional(),
  OFFICE_DEFAULT_LATITUDE: z.coerce.number().finite().gte(-90).lte(90).optional(),
  OFFICE_DEFAULT_LONGITUDE: z.coerce.number().finite().gte(-180).lte(180).optional(),
  OFFICE_DEFAULT_RADIUS_METERS: z.coerce.number().positive().default(100),
  MAX_GPS_ACCURACY_METERS: z.coerce.number().positive().default(100),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  // First month (YYYY-MM) of the paid leave policy: 1 paid leave day per month, unused days carry
  // forward, leave beyond the balance is LOP. Earlier months keep the old rule (all non-unpaid leave paid).
  PAID_LEAVE_START_MONTH: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'PAID_LEAVE_START_MONTH must use YYYY-MM').default('2026-12'),
  // Phone notifications. Web push (installed web app / browser) needs a VAPID key pair: generate one with
  // `npx web-push generate-vapid-keys`. Without the keys, web push is off; everything else works.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  // Contact for the push services: "mailto:you@company.com" or the https web address. Defaults to the https WEB_ORIGIN.
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/, 'VAPID_SUBJECT must start with mailto: or https://').optional(),
  // Optional: only needed if "enhanced push security" is turned on for the Expo project.
  EXPO_ACCESS_TOKEN: z.string().optional(),
  // IANA timezone used for attendance dates, EOD dates and payroll months.
  APP_TIMEZONE: z.string().default('Asia/Kolkata').refine(value => { try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; } }, { message: 'APP_TIMEZONE must be a valid IANA timezone' })
});

export const env = schema.superRefine((value, ctx) => {
  if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['JWT_REFRESH_SECRET'], message: 'JWT secrets must be different' });
}).parse(process.env);
