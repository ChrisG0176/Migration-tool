import { NextRequest, NextResponse } from 'next/server';
import {
  getKeycloakClientId,
  getKeycloakTokenEndpoint,
  getKeycloakUrl,
} from '@/lib/auth/config';
import { setAuthCookies } from '@/lib/auth/cookies';
import { decodeJwtPayload } from '@/lib/auth/jwt';

interface TokenRequestBody {
  code?: string;
  redirectUri?: string;
}

interface KeycloakTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const keycloakUrl = getKeycloakUrl();
  if (!keycloakUrl) {
    return NextResponse.json({ error: 'Keycloak is not configured' }, { status: 503 });
  }

  let body: TokenRequestBody;
  try {
    body = (await req.json()) as TokenRequestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { code, redirectUri } = body;
  if (!code || !redirectUri) {
    return NextResponse.json({ error: 'code and redirectUri are required' }, { status: 400 });
  }

  const tokenEndpoint = getKeycloakTokenEndpoint();
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: getKeycloakClientId(),
    code,
    redirect_uri: redirectUri,
  });

  const tokenRes = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  const tokenData = (await tokenRes.json()) as KeycloakTokenResponse;

  if (!tokenRes.ok || !tokenData.access_token) {
    return NextResponse.json(
      {
        error: tokenData.error ?? 'token_exchange_failed',
        description: tokenData.error_description ?? 'Keycloak token exchange failed',
      },
      { status: 401 },
    );
  }

  const expiresIn = tokenData.expires_in ?? 300;
  await setAuthCookies({
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn,
  });

  const claims = decodeJwtPayload(tokenData.access_token);

  return NextResponse.json({
    ok: true,
    expiresAt: claims?.exp ?? Math.floor(Date.now() / 1000) + expiresIn,
    user: {
      id: claims?.sub ?? '',
      email: claims?.email,
      name: claims?.name ?? claims?.preferred_username,
      roles: claims?.realm_access?.roles ?? [],
    },
  });
}
