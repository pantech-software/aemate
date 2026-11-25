// Shared setup for auth/rate-limit tests. Must be imported via vi.hoisted (see
// callers) so these values are in place before src/config/env.ts parses
// process.env. dotenv never overrides variables that are already set, so local
// .env files cannot leak real secrets into these tests.
export function setAuthTestEnv() {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/auth-tests-never-connects';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789abcdef0123456789';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef012345678';
  process.env.TRUST_PROXY_HOPS = '1';
  process.env.FACE_PROVIDER = 'disabled';
}
