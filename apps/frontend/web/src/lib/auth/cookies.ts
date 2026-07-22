import { cookies } from 'next/headers';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  isProduction,
} from './config';

export interface AuthCookieOptions {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
}

export async function setAuthCookies(opts: AuthCookieOptions): Promise<void> {
  const store = await cookies();
  const secure = isProduction();

  store.set(ACCESS_TOKEN_COOKIE, opts.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: opts.expiresIn,
  });

  if (opts.refreshToken) {
    store.set(REFRESH_TOKEN_COOKIE, opts.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
  }
}

export async function getAccessTokenFromCookie(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(ACCESS_TOKEN_COOKIE)?.value;
}

export async function getRefreshTokenFromCookie(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(REFRESH_TOKEN_COOKIE)?.value;
}

export async function clearAuthCookies(): Promise<void> {
  const store = await cookies();
  store.delete(ACCESS_TOKEN_COOKIE);
  store.delete(REFRESH_TOKEN_COOKIE);
}
