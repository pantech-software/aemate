import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { env } from './config/env.js';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE';
export type AuthClaims = { sub: string; loginId: string; role: UserRole; employeeId?: string; tokenType: 'access'|'refresh' };
export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });
export const verifyPassword = (hash: string, password: string) => argon2.verify(hash, password);
export function signAccessToken(claims: Omit<AuthClaims, 'tokenType'>) { return jwt.sign({ ...claims, tokenType: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' }); }
export function signRefreshToken(claims: Omit<AuthClaims, 'tokenType'>) { return jwt.sign({ ...claims, tokenType: 'refresh' }, env.JWT_REFRESH_SECRET, { expiresIn: '7d' }); }
export function verifyAccessToken(token: string) { return jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthClaims; }
export function verifyRefreshToken(token: string) { const claims = jwt.verify(token, env.JWT_REFRESH_SECRET) as AuthClaims; if (claims.tokenType !== 'refresh') throw new Error('Invalid refresh token'); return claims; }
