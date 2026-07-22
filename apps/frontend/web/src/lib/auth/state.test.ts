import { describe, expect, it } from 'vitest';
import { decodeReturnTo, encodeReturnTo } from './state';

describe('auth state', () => {
  it('round-trips return path', () => {
    const path = '/en/discovery?project=abc';
    expect(decodeReturnTo(encodeReturnTo(path), '/en/dashboard')).toBe(path);
  });

  it('returns fallback for invalid state', () => {
    expect(decodeReturnTo('not-valid!!!', '/en/dashboard')).toBe('/en/dashboard');
  });

  it('returns fallback when state is null', () => {
    expect(decodeReturnTo(null, '/en/dashboard')).toBe('/en/dashboard');
  });

  it('rejects decoded paths not starting with /', () => {
    const encoded = Buffer.from('evil-path', 'utf8').toString('base64url');
    expect(decodeReturnTo(encoded, '/en/dashboard')).toBe('/en/dashboard');
  });
});
