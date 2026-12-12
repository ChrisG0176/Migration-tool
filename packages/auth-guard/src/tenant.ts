import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from './interfaces/jwt-payload.interface';

const TENANT_GROUP_PREFIX = '/tenants/';

/**
 * Resolve the tenant boundary from an authenticated identity.
 *
 * A tenant claim is preferred. Keycloak groups are accepted only when they
 * follow the explicit /tenants/<id> convention. Missing or ambiguous context
 * fails closed so a request can never fall back to platform-wide data.
 */
export function resolveTenantId(user: JwtPayload): string {
  const claim = typeof user.tenant_id === 'string' ? user.tenant_id.trim() : '';
  const groupTenants = (user.groups ?? [])
    .filter((group) => group.startsWith(TENANT_GROUP_PREFIX))
    .map((group) => group.slice(TENANT_GROUP_PREFIX.length).trim())
    .filter(Boolean);
  const distinctGroupTenants = [...new Set(groupTenants)];

  if (claim && distinctGroupTenants.length > 0 && !distinctGroupTenants.includes(claim)) {
    throw new ForbiddenException('Authenticated tenant context is inconsistent');
  }
  if (claim) return claim;
  if (distinctGroupTenants.length === 1) return distinctGroupTenants[0];
  throw new ForbiddenException('Authenticated tenant context is required');
}
