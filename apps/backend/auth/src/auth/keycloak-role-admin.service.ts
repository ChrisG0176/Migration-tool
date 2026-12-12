import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const KEYCLOAK_ROLES = ['admin', 'engineer', 'viewer'] as const;
export type KeycloakRole = (typeof KEYCLOAK_ROLES)[number];
export const KEYCLOAK_ROLE_ADMIN = Symbol('KEYCLOAK_ROLE_ADMIN');

export interface KeycloakRoleAdmin {
  assignRealmRole(userId: string, role: KeycloakRole): Promise<void>;
}

/**
 * Assigns realm roles through Keycloak's Admin REST API. The local profile role
 * is only a display cache; RolesGuard authorizes from the next JWT issued by
 * Keycloak. This adapter deliberately fails closed when admin credentials are
 * not provisioned instead of changing the cache and claiming success.
 */
@Injectable()
export class KeycloakRoleAdminService implements KeycloakRoleAdmin {
  constructor(private readonly config: ConfigService) {}

  async assignRealmRole(userId: string, role: KeycloakRole): Promise<void> {
    if (!KEYCLOAK_ROLES.includes(role)) throw new Error(`Unsupported Keycloak role: ${role}`);

    const baseUrl = this.config.get<string>('PWT_MS_KEYCLOAK_INTERNAL_URL')
      ?? this.config.get<string>('PWT_MS_KEYCLOAK_PUBLIC_URL');
    const realm = this.config.get<string>('PWT_MS_KEYCLOAK_REALM');
    const username = this.config.get<string>('PWT_MS_KEYCLOAK_ADMIN_USER');
    const password = this.config.get<string>('PWT_MS_KEYCLOAK_ADMIN_PASSWORD');
    if (!baseUrl || !realm || !username || !password) {
      throw new ServiceUnavailableException('Keycloak role administration is not configured');
    }

    const tokenResponse = await fetch(`${baseUrl}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.get<string>('PWT_MS_KEYCLOAK_ADMIN_CLIENT_ID') ?? 'admin-cli',
        username,
        password,
        grant_type: 'password',
      }),
    });
    if (!tokenResponse.ok) {
      throw new ServiceUnavailableException(`Keycloak admin token request failed (${tokenResponse.status})`);
    }
    const tokenPayload = await tokenResponse.json() as { access_token?: string };
    if (!tokenPayload.access_token) throw new ServiceUnavailableException('Keycloak admin token response was incomplete');

    const roleResponse = await fetch(`${baseUrl}/admin/realms/${encodeURIComponent(realm)}/roles/${encodeURIComponent(role)}`, {
      headers: { authorization: `Bearer ${tokenPayload.access_token}` },
    });
    if (!roleResponse.ok) throw new ServiceUnavailableException(`Keycloak realm role lookup failed (${roleResponse.status})`);
    const roleRepresentation = await roleResponse.json() as { id?: string; name?: string };
    if (!roleRepresentation.id || roleRepresentation.name !== role) {
      throw new ServiceUnavailableException('Keycloak realm role representation was incomplete');
    }

    const assignmentResponse = await fetch(`${baseUrl}/admin/realms/${encodeURIComponent(realm)}/users/${encodeURIComponent(userId)}/role-mappings/realm`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokenPayload.access_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify([roleRepresentation]),
    });
    if (!assignmentResponse.ok) {
      throw new ServiceUnavailableException(`Keycloak realm role assignment failed (${assignmentResponse.status})`);
    }
  }
}
