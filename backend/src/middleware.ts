import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, type AuthClaims } from './security.js';
import { AuditLog } from './models.js';

declare global { namespace Express { interface Request { auth?: AuthClaims } } }
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' });
    req.auth = verifyAccessToken(header.slice(7));
    if (req.auth.tokenType !== 'access') return res.status(401).json({ error: 'Invalid access token' });
    next();
  } catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
}
export const requireAdmin = (req: Request, res: Response, next: NextFunction) => req.auth && ['ADMIN', 'SUPER_ADMIN'].includes(req.auth.role) ? next() : res.status(403).json({ error: 'Admin access required' });
export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => req.auth?.role === 'SUPER_ADMIN' ? next() : res.status(403).json({ error: 'Super-admin access required' });
export const requireEmployee = (req: Request, res: Response, next: NextFunction) => req.auth?.role === 'EMPLOYEE' ? next() : res.status(403).json({ error: 'Employee access required' });
export async function audit(req: Request, action: string, target: string, metadata?: unknown) { await AuditLog.create({ actor: req.auth?.loginId ?? 'SYSTEM', actorRole: req.auth?.role ?? 'SYSTEM', action, target, ip: req.ip, userAgent: req.get('user-agent'), metadata }); }
