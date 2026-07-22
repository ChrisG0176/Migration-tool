import { describe, expect, it } from 'vitest';
import { decodeJwtPayload, isTokenExpired } from './jwt';

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

describe('jwt helpers', () => {
  it('decodes payload claims', () => {
    const token = makeJwt({ sub: 'user-1', email: 'a@b.com', exp: 9999999999 });
    const claims = decodeJwtPayload(token);
    expect(claims?.sub).toBe('user-1');
    expect(claims?.email).toBe('a@b.com');
  });

  it('detects expired tokens', () => {
    const token = makeJwt({ exp: 1 });
    expect(isTokenExpired(token)).toBe(true);
  });

  it('accepts valid future tokens', () => {
    const token = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    expect(isTokenExpired(token)).toBe(false);
  });
});
