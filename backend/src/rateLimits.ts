import type { Express, Request } from 'express';
import rateLimit from 'express-rate-limit';
import { verifyAccessToken, verifyRefreshToken } from './security.js';

export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMITS = {
  // Failed sign-ins for one account from one IP address.
  loginAccountFailures: 10,
  // Failed sign-ins from one IP address across all accounts (an office NAT shares this).
  loginIpFailures: 50,
  // Token refreshes per user (per IP when the refresh token is invalid).
  refreshPerUser: 30,
  // Password-change attempts per user (per IP when unauthenticated).
  passwordChangePerUser: 10,
  // General API requests per user (per IP when unauthenticated).
  apiPerClient: 2000
} as const;

const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? 'unknown';

// Normalized so that case or whitespace variations of one login ID share a bucket.
export const normalizeLoginKey = (value: unknown) => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[​-‍﻿]/g, '').trim().toLowerCase().slice(0, 80)
  : '';

// Only a token with a valid signature may select a per-user bucket. Unverified
// claims would let an attacker exhaust another user's allowance.
function accessTokenSubject(req: Request) {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return undefined;
  try {
    const claims = verifyAccessToken(header.slice(7));
    return claims.tokenType === 'access' ? claims.sub : undefined;
  } catch { return undefined; }
}
function refreshTokenSubject(req: Request) {
  const token = req.body?.refreshToken;
  if (typeof token !== 'string' || !token) return undefined;
  try { return verifyRefreshToken(token).sub; } catch { return undefined; }
}
const userOrIpKey = (subject: string | undefined, req: Request) => subject ? `user:${subject}` : `ip:${clientIp(req)}`;

const common = { windowMs: RATE_LIMIT_WINDOW_MS, standardHeaders: 'draft-7' as const, legacyHeaders: false };

export type RateLimitValues = { [K in keyof typeof RATE_LIMITS]: number };

export function createRateLimiters(limits: RateLimitValues = RATE_LIMITS) {
  return {
    loginAccount: rateLimit({
      ...common,
      limit: limits.loginAccountFailures,
      skipSuccessfulRequests: true,
      keyGenerator: req => `${clientIp(req)}|${normalizeLoginKey(req.body?.loginId)}`,
      message: { error: 'Too many failed sign-in attempts for this account. Please try again later.' }
    }),
    loginIp: rateLimit({
      ...common,
      limit: limits.loginIpFailures,
      skipSuccessfulRequests: true,
      keyGenerator: req => clientIp(req),
      message: { error: 'Too many failed sign-in attempts. Please try again later.' }
    }),
    refresh: rateLimit({
      ...common,
      limit: limits.refreshPerUser,
      keyGenerator: req => userOrIpKey(refreshTokenSubject(req), req),
      message: { error: 'Too many session refresh requests. Please try again later.' }
    }),
    passwordChange: rateLimit({
      ...common,
      limit: limits.passwordChangePerUser,
      keyGenerator: req => userOrIpKey(accessTokenSubject(req), req),
      message: { error: 'Too many password change attempts. Please try again later.' }
    }),
    api: rateLimit({
      ...common,
      limit: limits.apiPerClient,
      keyGenerator: req => userOrIpKey(accessTokenSubject(req), req),
      message: { error: 'Too many requests. Please try again later.' }
    })
  };
}

export type RateLimiters = ReturnType<typeof createRateLimiters>;

// Login and refresh use separate buckets so that routine token refreshes can
// never lock users out of signing in, and vice versa. Only failed sign-ins
// count, so many employees signing in successfully behind one office NAT do
// not block each other. Both login routes share the same stores so splitting
// attempts across them does not double the allowance.
export function mountRateLimiters(app: Express, limiters: RateLimiters = createRateLimiters()) {
  app.use('/api/auth/admin/login', limiters.loginAccount, limiters.loginIp);
  app.use('/api/auth/employee/login', limiters.loginAccount, limiters.loginIp);
  app.use('/api/auth/refresh', limiters.refresh);
  app.use('/api/auth/change-password', limiters.passwordChange);
  app.use('/api', limiters.api);
  return limiters;
}
