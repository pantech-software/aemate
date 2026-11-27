import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from './config/env.js';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE';
// `tv` is the user's token version. Incrementing User.tokenVersion (password
// change, admin reset, account disabled) invalidates every token issued before.
export type AuthClaims = { sub: string; loginId: string; role: UserRole; employeeId?: string; tv?: number; tokenType: 'access' | 'refresh' };
export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });
export const verifyPassword = (hash: string, password: string) => argon2.verify(hash, password);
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
