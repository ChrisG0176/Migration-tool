export const IS_PUBLIC_KEY = 'nf:isPublic';
export const ROLES_KEY = 'nf:roles';
export const PERMISSIONS_KEY = 'nf:permissions';
export const CURRENT_USER_KEY = 'nf:currentUser';

export const KEYCLOAK_REALM_ACCESS_KEY = 'realm_access';
export const KEYCLOAK_RESOURCE_ACCESS_KEY = 'resource_access';

/**
 * Service-to-service (internal) routes - ADR-003.
 * These MIRROR `@pwt-ms/internal-auth` (IS_INTERNAL_ROUTE_KEY,
 * INTERNAL_REQUEST_VERIFIER, INTERNAL_AUTH_VERIFIED) so that this package does
 * not depend on internal-auth. A test in internal-auth asserts they match.
 */
export const INTERNAL_ROUTE_KEY = 'isInternalRoute';
export const INTERNAL_REQUEST_VERIFIER = 'PWT_MS_INTERNAL_REQUEST_VERIFIER';
export const INTERNAL_AUTH_VERIFIED = Symbol.for('pwt-ms.internal-auth.verified');
