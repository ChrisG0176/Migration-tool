export interface JwtClaims {
  sub?: string;
  email?: string;
  name?: string;
  preferred_username?: string;
  exp?: number;
  realm_access?: { roles?: string[] };
}

export function decodeJwtPayload(token: string): JwtClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload) as JwtClaims;
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string, skewMs = 30_000): boolean {
  const claims = decodeJwtPayload(token);
  if (!claims?.exp) return true;
  return Date.now() >= claims.exp * 1000 - skewMs;
}
