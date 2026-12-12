export interface JwtPayload {
  sub: string;
  email?: string;
  email_verified?: boolean;
  preferred_username?: string;
  given_name?: string;
  family_name?: string;
  name?: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  jti?: string;
  azp?: string;
  sid?: string;
  realm_access?: { roles: string[] };
  resource_access?: Record<string, { roles: string[] }>;
  scope?: string;
  /** Preferred tenant claim issued by the identity provider. */
  tenant_id?: string;
  /** Optional Keycloak group claims; tenant groups use /tenants/<id>. */
  groups?: string[];
}

export interface AuthenticatedRequest extends Request {
  user: JwtPayload;
}
