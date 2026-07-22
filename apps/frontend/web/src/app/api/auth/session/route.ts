import { NextResponse } from 'next/server';
import { getAccessTokenFromCookie } from '@/lib/auth/cookies';
import { decodeJwtPayload, isTokenExpired } from '@/lib/auth/jwt';
import { refreshTokensFromCookie } from '@/lib/auth/refresh-server';

export async function GET(): Promise<NextResponse> {
  const token = await getAccessTokenFromCookie();

  if (token && !isTokenExpired(token)) {
    const claims = decodeJwtPayload(token);
    if (!claims?.exp) {
      return NextResponse.json({ error: 'invalid_token' }, { status: 401 });
    }

    return NextResponse.json({
      accessToken: token,
      expiresAt: claims.exp,
      user: {
        id: claims.sub ?? '',
        email: claims.email,
        name: claims.name ?? claims.preferred_username,
        roles: claims.realm_access?.roles ?? [],
      },
    });
  }

  const refreshed = await refreshTokensFromCookie();
  if (!refreshed) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }

  return NextResponse.json(refreshed);
}
