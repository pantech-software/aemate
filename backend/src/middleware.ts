import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, type AuthClaims } from './security.js';
import { AuditLog, User } from './models.js';
import { authGeneration, cachedUser, rememberUser, type CachedUser } from './authCache.js';

declare global { namespace Express { interface Request { auth?: AuthClaims } } }

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  let claims: AuthClaims;
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
    claims = verifyAccessToken(header.slice(7));
    if (claims.tokenType !== 'access') return res.status(401).json({ error: 'Invalid access token' });
  } catch { return res.status(401).json({ error: 'Your session has expired. Please sign in again.' }); }
  try {
    // Re-check the account on every request so disabling an employee, deleting
    // them, or changing a password takes effect immediately rather than when
    // the access token expires.
    // Remembered for a few seconds (cleared at once when any user changes): saves a database trip per call.
    let user = cachedUser(claims.sub);
    if (user === undefined) {
      const lookedUpAt = authGeneration();
      user = await User.findById(claims.sub).select('loginId role employeeId status tokenVersion').lean() as CachedUser | null;
      rememberUser(claims.sub, user, lookedUpAt);
    }
    if (!user || user.status !== 'ACTIVE' || (user.tokenVersion ?? 0) !== (claims.tv ?? 0)) return res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
    req.auth = { sub: String(user._id ?? (user as any).id), loginId: user.loginId, role: user.role as AuthClaims['role'], ...(user.employeeId ? { employeeId: user.employeeId } : {}), tv: user.tokenVersion ?? 0, tokenType: 'access' };
    next();
  } catch (error) { next(error); }
}
export const requireAdmin = (req: Request, res: Response, next: NextFunction) => req.auth && ['ADMIN', 'SUPER_ADMIN'].includes(req.auth.role) ? next() : res.status(403).json({ error: 'Admin access required' });
export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => req.auth?.role === 'SUPER_ADMIN' ? next() : res.status(403).json({ error: 'Super-admin access required' });
export const requireEmployee = (req: Request, res: Response, next: NextFunction) => req.auth?.role === 'EMPLOYEE' && req.auth.employeeId ? next() : res.status(403).json({ error: 'Employee access required' });
export async function audit(req: Request, action: string, target: string, metadata?: unknown) { await AuditLog.create({ actor: req.auth?.loginId ?? 'SYSTEM', actorRole: req.auth?.role ?? 'SYSTEM', action, target, ip: req.ip, userAgent: req.get('user-agent'), metadata }); }
/** For record-only entries (someone viewed a report): written without making the person wait for it. */
export function auditInBackground(req: Request, action: string, target: string, metadata?: unknown) { void audit(req, action, target, metadata).catch(error => console.warn('Audit log write failed', action, (error as Error).message)); }
