import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from './config/env.js';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE';
// `tv` is the user's token version. Incrementing User.tokenVersion (password
// change, admin reset, account disabled) invalidates every token issued before.
export type AuthClaims = { sub: string; loginId: string; role: UserRole; employeeId?: string; tv?: number; tokenType: 'access' | 'refresh' };
// OWASP's recommended argon2id setting (19 MiB, 2 passes, 1 lane). The library default (64 MiB, 3 passes,
// 4 lanes) does about 5x the work and takes ~1 s per sign-in on a small, CPU-throttled instance, and each
// concurrent sign-in holds 64 MiB. verify() reads the parameters from the stored hash, so older hashes keep
// working and are upgraded on the next successful sign-in (see passwordNeedsRehash).
export const PASSWORD_HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (password: string) => argon2.hash(password, PASSWORD_HASH_OPTIONS);
export const verifyPassword = (hash: string, password: string) => argon2.verify(hash, password);
/** True when a stored hash was made with other parameters than PASSWORD_HASH_OPTIONS. */
export function passwordNeedsRehash(hash: string) {
  try { return argon2.needsRehash(hash, PASSWORD_HASH_OPTIONS); } catch { return false; }
}
export function signAccessToken(claims: Omit<AuthClaims, 'tokenType'>) { return jwt.sign({ ...claims, tokenType: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' }); }
export function signRefreshToken(claims: Omit<AuthClaims, 'tokenType'>) { return jwt.sign({ ...claims, tokenType: 'refresh' }, env.JWT_REFRESH_SECRET, { expiresIn: '7d' }); }
export function verifyAccessToken(token: string) { return jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthClaims; }
export function verifyRefreshToken(token: string) { const claims = jwt.verify(token, env.JWT_REFRESH_SECRET) as AuthClaims; if (claims.tokenType !== 'refresh') throw new Error('Invalid refresh token'); return claims; }

export const MIN_PASSWORD_LENGTH = 8;
/** Returns a user-facing reason the password is not acceptable, or null when it is. */
export function passwordProblem(password: string, loginId: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 200) return 'Password must be at most 200 characters.';
  if (password.trim().toLowerCase() === loginId.trim().toLowerCase()) return 'Password cannot be the same as your login ID.';
  return null;
}

type TokenUser = { id: string; loginId: string; role: string; employeeId?: string | null; tokenVersion?: number | null };
export function issueTokens(user: TokenUser) {
  const claims = { sub: user.id, loginId: user.loginId, role: user.role as UserRole, ...(user.employeeId ? { employeeId: user.employeeId } : {}), tv: user.tokenVersion ?? 0 };
  return { accessToken: signAccessToken(claims), refreshToken: signRefreshToken(claims) };
}
