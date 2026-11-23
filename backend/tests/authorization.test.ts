import { describe, expect, it, vi } from 'vitest';
import { requireAdmin, requireSuperAdmin } from '../src/middleware.js';

function responseMock() {
  const response: any = {};
  response.status = vi.fn(() => response);
  response.json = vi.fn(() => response);
  return response;
}

describe('privileged role authorization', () => {
  it.each(['ADMIN', 'SUPER_ADMIN'])('allows %s through standard admin authorization', role => {
    const next = vi.fn();
    requireAdmin({ auth: { role } } as any, responseMock(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('reserves attendance correction for super admin', () => {
    const next = vi.fn();
    const response = responseMock();
    requireSuperAdmin({ auth: { role: 'ADMIN' } } as any, response, next);
    expect(next).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(403);
  });

  it('allows super admin through super-admin authorization', () => {
    const next = vi.fn();
    requireSuperAdmin({ auth: { role: 'SUPER_ADMIN' } } as any, responseMock(), next);
    expect(next).toHaveBeenCalledOnce();
  });
});
