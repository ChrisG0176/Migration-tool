/** Encode/decode post-login return paths in OIDC state parameter. */

export function encodeReturnTo(path: string): string {
  return Buffer.from(path, 'utf8').toString('base64url');
}

export function decodeReturnTo(state: string | null, fallback: string): string {
  if (!state) return fallback;
  try {
    const decoded = Buffer.from(state, 'base64url').toString('utf8');
    if (!decoded.startsWith('/')) return fallback;
    return decoded;
  } catch {
    return fallback;
  }
}
