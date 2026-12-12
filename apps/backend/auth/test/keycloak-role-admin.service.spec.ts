import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { KeycloakRoleAdminService } from '../src/auth/keycloak-role-admin.service';

const config = (values: Record<string, string>) => ({
  get: jest.fn((key: string) => values[key]),
} as unknown as ConfigService);

describe('KeycloakRoleAdminService', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock;
  });

  it('gets the realm role and assigns it to the user', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ access_token: 'admin-token' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'role-id', name: 'admin' }) })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await new KeycloakRoleAdminService(config({
      PWT_MS_KEYCLOAK_INTERNAL_URL: 'http://keycloak:8080',
      PWT_MS_KEYCLOAK_REALM: 'pwt-migration',
      PWT_MS_KEYCLOAK_ADMIN_USER: 'admin',
      PWT_MS_KEYCLOAK_ADMIN_PASSWORD: 'secret',
    })).assignRealmRole('user-id', 'admin');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1]).toEqual(expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual([{ id: 'role-id', name: 'admin' }]);
  });

  it('fails closed when Keycloak administration is not configured', async () => {
    await expect(new KeycloakRoleAdminService(config({})).assignRealmRole('user-id', 'admin'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not expose response bodies when token acquisition fails', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(new KeycloakRoleAdminService(config({
      PWT_MS_KEYCLOAK_INTERNAL_URL: 'http://keycloak:8080',
      PWT_MS_KEYCLOAK_REALM: 'pwt-migration',
      PWT_MS_KEYCLOAK_ADMIN_USER: 'admin',
      PWT_MS_KEYCLOAK_ADMIN_PASSWORD: 'secret',
    })).assignRealmRole('user-id', 'viewer')).rejects.toThrow('(401)');
  });
});
