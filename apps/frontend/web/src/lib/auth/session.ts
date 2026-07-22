'use client';

/** In-memory access token cache — tokens are stored httpOnly; session API provides short-lived access for API calls. */

let cachedToken: string | null = null;
let cacheExpiryMs = 0;

export interface SessionUser {
  id: string;
  email?: string;
  name?: string;
  roles: string[];
}

export interface SessionResponse {
  accessToken: string;
  expiresAt: number;
  user: SessionUser;
}

export async function getAccessToken(): Promise<string | null> {
  if (cachedToken && Date.now() < cacheExpiryMs - 30_000) {
    return cachedToken;
  }

  const session = await fetchSession();
  return session?.accessToken ?? null;
}

async function fetchSession(): Promise<SessionResponse | null> {
  const res = await fetch('/api/auth/session', { credentials: 'include' });
  if (!res.ok) {
    clearAccessTokenCache();
    return null;
  }

  const data = (await res.json()) as SessionResponse;
  cachedToken = data.accessToken;
  cacheExpiryMs = data.expiresAt * 1000;
  return data;
}

export async function getSession(): Promise<SessionResponse | null> {
  return fetchSession();
}

export async function refreshSession(): Promise<SessionResponse | null> {
  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  });

  if (!res.ok) {
    clearAccessTokenCache();
    return null;
  }

  const data = (await res.json()) as SessionResponse;
  cachedToken = data.accessToken;
  cacheExpiryMs = data.expiresAt * 1000;
  return data;
}

export async function logout(locale: string): Promise<void> {
  clearAccessTokenCache();

  const res = await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locale }),
  });

  let logoutUrl = `/${locale}/dashboard`;
  if (res.ok) {
    const data = (await res.json()) as { logoutUrl?: string };
    if (data.logoutUrl) logoutUrl = data.logoutUrl;
  }

  window.location.href = logoutUrl;
}

export function clearAccessTokenCache(): void {
  cachedToken = null;
  cacheExpiryMs = 0;
}
