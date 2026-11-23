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
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.preprocess(normalizeMongoUri, z.string().min(1).refine((value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'), { message: 'MONGODB_URI must start with mongodb:// or mongodb+srv://' })),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ADMIN_LOGIN_ID: z.string().default('vospl2098'),
  // Used to bootstrap the single admin account on first startup.
  ADMIN_PASSWORD: z.string().optional(),
  SUPER_ADMIN_LOGIN_ID: z.string().email().default('pantechsoftware2@gmail.com'),
  // Required in production so the super-admin bootstrap never relies on a checked-in secret.
  SUPER_ADMIN_PASSWORD: z.string().min(10).optional(),
  OFFICE_DEFAULT_LATITUDE: z.coerce.number().finite().gte(-90).lte(90).optional(),
  OFFICE_DEFAULT_LONGITUDE: z.coerce.number().finite().gte(-180).lte(180).optional(),
  OFFICE_DEFAULT_RADIUS_METERS: z.coerce.number().positive().default(100),
  MAX_GPS_ACCURACY_METERS: z.coerce.number().positive().default(100),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  FACE_PROVIDER: z.enum(['disabled', 'OPEN_SOURCE_AI']).default('disabled'),
  FACE_API_URL: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional()),
  FACE_API_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  BIOMETRIC_ENCRYPTION_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  FACE_MODEL_PATH: z.string().min(1).optional(),
  LIVENESS_MODEL_PATH: z.string().min(1).optional(),
  FACE_MODEL_VERSION: z.string().min(1).default('unset'),
  LIVENESS_MODEL_VERSION: z.string().min(1).default('unset'),
  FACE_MATCH_THRESHOLD: z.coerce.number().min(0).max(1).default(0.72),
  LIVENESS_THRESHOLD: z.coerce.number().min(0).max(1).default(0.8),
  FACE_MAX_CAPTURE_FRAMES: z.coerce.number().int().min(1).max(10).default(5)
});

export const env = schema.superRefine((value, ctx) => {
  if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['JWT_REFRESH_SECRET'], message: 'JWT secrets must be different' });
  if (value.SUPER_ADMIN_LOGIN_ID === value.ADMIN_LOGIN_ID) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SUPER_ADMIN_LOGIN_ID'], message: 'Super-admin and admin login IDs must be different' });
  if (value.NODE_ENV === 'production' && !value.SUPER_ADMIN_PASSWORD) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SUPER_ADMIN_PASSWORD'], message: 'SUPER_ADMIN_PASSWORD is required in production' });
  if (value.FACE_PROVIDER === 'OPEN_SOURCE_AI' && !value.FACE_MODEL_PATH) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FACE_MODEL_PATH'], message: 'FACE_MODEL_PATH is required for open-source face verification' });
  if (value.FACE_PROVIDER === 'OPEN_SOURCE_AI' && !value.LIVENESS_MODEL_PATH) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['LIVENESS_MODEL_PATH'], message: 'LIVENESS_MODEL_PATH is required for open-source liveness verification' });
  if (value.FACE_PROVIDER === 'OPEN_SOURCE_AI' && !value.FACE_API_URL) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FACE_API_URL'], message: 'FACE_API_URL is required for open-source face verification' });
  if (value.FACE_PROVIDER === 'OPEN_SOURCE_AI' && !value.FACE_API_KEY) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FACE_API_KEY'], message: 'FACE_API_KEY is required for internal biometric service authentication' });
  if (value.FACE_PROVIDER === 'OPEN_SOURCE_AI' && !value.BIOMETRIC_ENCRYPTION_KEY) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['BIOMETRIC_ENCRYPTION_KEY'], message: 'BIOMETRIC_ENCRYPTION_KEY is required to encrypt embeddings' });
}).parse(process.env);
