import { describe, expect, it } from 'vitest';
import { can, hasAnyRole } from './roles';

describe('role gating (mirrors backend @Roles)', () => {
  it('admin can do everything', () => {
    for (const p of ['manageCredentials', 'approvePlans', 'operateMigrationPlans', 'listCredentials', 'operateHosts', 'deleteHosts'] as const) {
      expect(can(['admin'], p)).toBe(true);
    }
  });

  it('engineer lists credentials and operates hosts, but cannot manage credentials or delete hosts', () => {
    expect(can(['engineer'], 'listCredentials')).toBe(true);
    expect(can(['engineer'], 'operateHosts')).toBe(true);
    expect(can(['engineer'], 'manageCredentials')).toBe(false);
    expect(can(['engineer'], 'deleteHosts')).toBe(false);
    expect(can(['engineer'], 'approvePlans')).toBe(false);
    expect(can(['engineer'], 'operateMigrationPlans')).toBe(true);
  });

  it('viewer and unauthenticated users get nothing', () => {
    for (const p of ['manageCredentials', 'approvePlans', 'operateMigrationPlans', 'listCredentials', 'operateHosts', 'deleteHosts'] as const) {
      expect(can(['viewer'], p)).toBe(false);
      expect(can([], p)).toBe(false);
      expect(can(undefined, p)).toBe(false);
    }
  });

  it('physical servers (§4b): engineer operates but cannot delete or reset host keys; viewer nothing', () => {
    for (const p of ['operateServers', 'deleteServers', 'resetHostKey'] as const) {
      expect(can(['admin'], p)).toBe(true);
      expect(can(['viewer'], p)).toBe(false);
      expect(can([], p)).toBe(false);
    }
    expect(can(['engineer'], 'operateServers')).toBe(true);
    expect(can(['engineer'], 'deleteServers')).toBe(false);
    expect(can(['engineer'], 'resetHostKey')).toBe(false);
  });

  it('ignores unrelated Keycloak realm roles', () => {
    expect(hasAnyRole(['offline_access', 'uma_authorization'], ['admin'])).toBe(false);
    expect(hasAnyRole(['offline_access', 'admin'], ['admin'])).toBe(true);
  });
});
