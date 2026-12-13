import { describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { hashPassword, passwordNeedsRehash, verifyPassword } from '../src/security.js';

describe('password hashing', () => {
  it('uses the OWASP argon2id parameters and flags older hashes for an upgrade', async () => {
    const current = await hashPassword('correct horse battery');
    expect(current).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(passwordNeedsRehash(current)).toBe(false);
    expect(await verifyPassword(current, 'correct horse battery')).toBe(true);
    // Hashes made with the library defaults before this change still verify, and are upgraded on sign-in.
    const legacy = await argon2.hash('correct horse battery', { type: argon2.argon2id });
    expect(await verifyPassword(legacy, 'correct horse battery')).toBe(true);
    expect(passwordNeedsRehash(legacy)).toBe(true);
    expect(passwordNeedsRehash('not-a-hash')).toBe(false);
  });
});
