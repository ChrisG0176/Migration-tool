/**
 * Client-side role checks for showing/hiding actions (ADR-011). The backend
 * `@Roles` guards stay the enforcement point; this only avoids offering
 * actions a user cannot perform. Roles come from the Keycloak realm roles that
 * `/api/auth/session` exposes as `user.roles`.
 */

export type AppRole = 'admin' | 'engineer' | 'viewer';

/** Mirrors the backend `@Roles` decorators of the routes the UI calls. */
export const PERMISSIONS = {
  /** POST/DELETE /migration-center/credentials */
  manageCredentials: ['admin'],
  /** POST /hyperv-migration/plans/:id/approve */
  approvePlans: ['admin'],
  /** POST /hyperv-migration/plans/:id/pause|resume */
  operateMigrationPlans: ['admin', 'engineer'],
  /** GET /migration-center/credentials */
  listCredentials: ['admin', 'engineer'],
  /** POST/PATCH hosts, test-connection, discover */
  operateHosts: ['admin', 'engineer'],
  /** DELETE /hosts/:id */
  deleteHosts: ['admin'],
  /** POST/PATCH standalone-inventory servers, test-connection, discover (§4b) */
  operateServers: ['admin', 'engineer'],
  /** DELETE standalone-inventory/servers/:id (§4b) */
  deleteServers: ['admin'],
  /** PATCH servers/:id {resetHostKey:true} (§4b, ADR-013) */
  resetHostKey: ['admin'],
} as const satisfies Record<string, readonly AppRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function hasAnyRole(roles: readonly string[] | null | undefined, required: readonly string[]): boolean {
  if (!roles || roles.length === 0) return false;
  return required.some((r) => roles.includes(r));
}

export function can(roles: readonly string[] | null | undefined, permission: Permission): boolean {
  return hasAnyRole(roles, PERMISSIONS[permission]);
}
