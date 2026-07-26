/** Keycloak / auth configuration — supports NEXT_PUBLIC_KEYCLOAK_* and legacy NEXT_PUBLIC_KC_* names. */

export const ACCESS_TOKEN_COOKIE = 'nf_access_token';
export const REFRESH_TOKEN_COOKIE = 'nf_refresh_token';

/**
 * The app's own public origin, used to build the OAuth redirect_uri and
 * post-logout redirect sent to Keycloak. Next.js's standalone server
 * defaults `experimental.trustHostHeader` to false, so `req.nextUrl.origin`
 * is derived from the server's own bind hostname/port, not the incoming
 * Host header. This container runs with HOSTNAME=0.0.0.0 (required so the
 * standalone server binds to all interfaces instead of Docker's injected
 * container-ID hostname - see apps/frontend/web/Dockerfile), so
 * `req.nextUrl.origin` is always "http://0.0.0.0:3000" regardless of the
 * real client-facing host. Keycloak's `pwt-migration-web` client only
 * accepts a fixed, pre-registered redirect_uri (realm-export.json:
 * "https://app.pwt-migration.internal/*" or "http://localhost:3000/*"), so
 * that value can never be derived correctly from a live request in this
 * deployment anyway - it has to come from explicit config. Confirmed live:
 * without this override, every login attempt through the web frontend
 * built a redirect_uri Keycloak's own allow-list always rejects with a 400.
 */
export function getAppUrl(fallbackOrigin: string): string {
  return process.env['NEXT_PUBLIC_APP_URL'] ?? fallbackOrigin;
}

export function getKeycloakUrl(): string {
  return (
    process.env['NEXT_PUBLIC_KEYCLOAK_URL'] ??
    process.env['NEXT_PUBLIC_KC_URL'] ??
    ''
  );
}

export function getKeycloakRealm(): string {
  return (
    process.env['NEXT_PUBLIC_KEYCLOAK_REALM'] ??
    process.env['NEXT_PUBLIC_KC_REALM'] ??
    'pwt-migration'
  );
}

export function getKeycloakClientId(): string {
  return (
    process.env['NEXT_PUBLIC_KEYCLOAK_CLIENT_ID'] ??
    process.env['NEXT_PUBLIC_KC_CLIENT_ID'] ??
    'pwt-migration-web'
  );
}

/**
 * Internal, Docker-network-reachable Keycloak base URL, used only for
 * direct server-to-Keycloak calls (the OAuth token exchange and the
 * refresh_token grant). NEXT_PUBLIC_KEYCLOAK_URL is the browser-facing
 * public URL (e.g. https://auth.your-domain.com) and is not reachable
 * from inside this container - confirmed live: the token exchange failed
 * with "TypeError: fetch failed ... ECONNREFUSED" trying to reach it
 * server-side. Every backend service already needs this same split
 * (PWT_MS_KEYCLOAK_JWKS_URI, an internal URL, vs PWT_MS_KEYCLOAK_ISSUER,
 * a public-facing value) - the frontend's server-side code never had an
 * internal URL to use at all. Falls back to the public URL so local dev
 * (where Keycloak is reachable at the same address either way) keeps
 * working unconfigured.
 */
export function getKeycloakInternalUrl(): string {
  return process.env['KEYCLOAK_INTERNAL_URL'] ?? getKeycloakUrl();
}

export function getKeycloakTokenEndpoint(): string {
  const base = getKeycloakInternalUrl();
  const realm = getKeycloakRealm();
  return `${base}/realms/${realm}/protocol/openid-connect/token`;
}

export function getKeycloakLogoutUrl(postLogoutRedirectUri: string): string {
  const base = `${getKeycloakUrl()}/realms/${getKeycloakRealm()}/protocol/openid-connect/logout`;
  const params = new URLSearchParams({
    client_id: getKeycloakClientId(),
    post_logout_redirect_uri: postLogoutRedirectUri,
  });
  return `${base}?${params.toString()}`;
}

export function getCallbackUrl(origin: string, locale: string): string {
  return `${origin}/${locale}/auth/callback`;
}

export function isProduction(): boolean {
  return process.env['NODE_ENV'] === 'production';
}
