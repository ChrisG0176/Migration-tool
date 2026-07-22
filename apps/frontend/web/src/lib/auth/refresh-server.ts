import {
  getKeycloakClientId,
  getKeycloakTokenEndpoint,
  getKeycloakUrl,
} from './config';
import { getRefreshTokenFromCookie, setAuthCookies } from './cookies';
import { decodeJwtPayload } from './jwt';

export interface ServerSessionPayload {
  accessToken: string;
  expiresAt: number;
  user: {
    id: string;
    email?: string;
    name?: string;
    roles: string[];
  };
}

interface KeycloakTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

function buildSessionPayload(accessToken: string, expiresIn: number): ServerSessionPayload {
  const claims = decodeJwtPayload(accessToken);
  return {
    accessToken,
    expiresAt: claims?.exp ?? Math.floor(Date.now() / 1000) + expiresIn,
    user: {
      id: claims?.sub ?? '',
      email: claims?.email,
      name: claims?.name ?? claims?.preferred_username,
      roles: claims?.realm_access?.roles ?? [],
    },
  };
}

/** Exchange refresh_token cookie for new tokens and update httpOnly cookies. */
export async function refreshTokensFromCookie(): Promise<ServerSessionPayload | null> {
  if (!getKeycloakUrl()) return null;

  const refreshToken = await getRefreshTokenFromCookie();
  if (!refreshToken) return null;

  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: getKeycloakClientId(),
    refresh_token: refreshToken,
  });

  const tokenRes = await fetch(getKeycloakTokenEndpoint(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  const tokenData = (await tokenRes.json()) as KeycloakTokenResponse;
  if (!tokenRes.ok || !tokenData.access_token) return null;

  const expiresIn = tokenData.expires_in ?? 300;
  await setAuthCookies({
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token ?? refreshToken,
    expiresIn,
  });

  return buildSessionPayload(tokenData.access_token, expiresIn);
}
