/** Keycloak / auth configuration — supports NEXT_PUBLIC_KEYCLOAK_* and legacy NEXT_PUBLIC_KC_* names. */

export const ACCESS_TOKEN_COOKIE = 'nf_access_token';
export const REFRESH_TOKEN_COOKIE = 'nf_refresh_token';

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

export function getKeycloakTokenEndpoint(): string {
  const base = getKeycloakUrl();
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
