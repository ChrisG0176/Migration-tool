import createMiddleware from 'next-intl/middleware';
import { type NextRequest, NextResponse } from 'next/server';
import { routing } from './i18n/routing';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  getAppUrl,
  getCallbackUrl,
  getKeycloakClientId,
  getKeycloakRealm,
  getKeycloakUrl,
} from './lib/auth/config';
import { encodeReturnTo } from './lib/auth/state';

function isTokenExpired(token: string): boolean {
  try {
    const segment = token.split('.')[1];
    if (!segment) return true;
    const payload = JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/')));
    return Date.now() >= (payload.exp as number) * 1000;
  } catch {
    return true;
  }
}

const i18nMiddleware = createMiddleware(routing);

const PUBLIC_PATHS = ['/login', '/auth/callback', '/api/auth'];

function getLocaleFromPath(pathname: string): string {
  const segment = pathname.split('/').filter(Boolean)[0];
  if (segment && routing.locales.includes(segment as 'en' | 'de' | 'fr')) {
    return segment;
  }
  return routing.defaultLocale;
}

function buildKeycloakLoginUrl(redirectUri: string, state: string): string {
  const base = `${getKeycloakUrl()}/realms/${getKeycloakRealm()}/protocol/openid-connect/auth`;
  const params = new URLSearchParams({
    client_id: getKeycloakClientId(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid profile email',
    state,
  });
  return `${base}?${params.toString()}`;
}

export default function middleware(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  const keycloakUrl = getKeycloakUrl();

  const isPublic = PUBLIC_PATHS.some((p) => pathname.includes(p));
  if (!isPublic) {
    const token = req.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
    const hasRefresh = Boolean(req.cookies.get(REFRESH_TOKEN_COOKIE)?.value);
    const needsLogin = !token || isTokenExpired(token);

    if (needsLogin && !hasRefresh) {
      if (keycloakUrl) {
        const locale = getLocaleFromPath(pathname);
        const callbackUri = getCallbackUrl(getAppUrl(req.nextUrl.origin), locale);
        const returnTo = pathname + req.nextUrl.search;
        const state = encodeReturnTo(returnTo);
        return NextResponse.redirect(buildKeycloakLoginUrl(callbackUri, state));
      }
    }
  }

  return i18nMiddleware(req);
}

export const config = {
  // `/api` must be excluded here, not just handled via the isPublic check
  // below - isPublic only skips the login-redirect branch, but execution
  // always falls through to i18nMiddleware(req) afterwards. next-intl's
  // middleware locale-prefixes any unprefixed path it sees, including API
  // routes, since it has no notion of "this path is an API route." Every
  // POST to /api/auth/{token,refresh,logout,session} was getting redirected
  // to a nonexistent /en/api/auth/... path and 404ing - confirmed live by
  // completing a real Keycloak login through to the token-exchange step.
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)'],
};
