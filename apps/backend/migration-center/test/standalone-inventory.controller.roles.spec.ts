// M0-07 / ADR-011 / M2-05: RBAC metadata on every mutating handler of StandaloneInventoryController.
// viewer = read-only; engineer = register/update/test/discover; admin = engineer + delete (+ resetHostKey,
// which the service enforces because PATCH itself is admin + engineer).
// RolesGuard grants access if the user has ANY listed role, so 'admin' is listed explicitly.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import 'reflect-metadata';
import { ForbiddenException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '@pwt-ms/auth-guard';
import { StandaloneInventoryController } from '../src/standalone-inventory/standalone-inventory.controller';
import { ADMIN, ENGINEER, makeStandaloneHarness } from './helpers/standalone-harness';

const MUTATING = new Set<RequestMethod>([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

const EXPECTED_ROLES: Record<string, string[]> = {
  registerServer: ['admin', 'engineer'],
  updateServer: ['admin', 'engineer'],
  removeServer: ['admin'],
  testConnection: ['admin', 'engineer'],
  discoverServer: ['admin', 'engineer'],
  // legacy (deprecated)
  upsert: ['admin', 'engineer'],
  deleteServer: ['admin'],
};

describe('StandaloneInventoryController RBAC (M0-07, M2-05)', () => {
  const reflector = new Reflector();
  const proto = StandaloneInventoryController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const handlers = Object.getOwnPropertyNames(proto).filter(
    (name) => name !== 'constructor' && Reflect.hasMetadata(METHOD_METADATA, proto[name]!),
  );
  const mutating = handlers.filter((name) => MUTATING.has(Reflect.getMetadata(METHOD_METADATA, proto[name]!)));
  const reads = handlers.filter((name) => !mutating.includes(name));

  it('every mutating handler is listed in the role matrix', () => {
    expect([...mutating].sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());
  });

  it.each(Object.entries(EXPECTED_ROLES))('%s requires roles %j', (name, roles) => {
    expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toEqual(roles);
  });

  it('no mutating handler is open to viewer, and admin is always allowed', () => {
    for (const name of mutating) {
      const roles = reflector.get<string[]>(ROLES_KEY, proto[name]!) ?? [];
      expect(roles).not.toContain('viewer');
      expect(roles).toContain('admin');
    }
  });

  it('read handlers stay open to every authenticated role', () => {
    expect(reads.sort()).toEqual(['getRun', 'getServer', 'getServerDetail', 'getServers', 'getSummary', 'listRuns', 'listServers']);
    for (const name of reads) {
      expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toBeUndefined();
    }
  });

  it('no class-level role restriction overrides handler roles', () => {
    expect(reflector.get<string[]>(ROLES_KEY, StandaloneInventoryController)).toBeUndefined();
  });

  it('static servers / runs / summary routes are declared before the legacy /:id routes', () => {
    const paths = handlers.map((n) => `${Reflect.getMetadata(METHOD_METADATA, proto[n]!)} ${Reflect.getMetadata(PATH_METADATA, proto[n]!)}`);
    const firstParam = paths.findIndex((p) => p.endsWith(' :id'));
    for (const p of ['servers', 'runs/:runId', 'summary']) {
      const i = paths.findIndex((x) => x.endsWith(` ${p}`));
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(firstParam);
    }
  });

  it('resetHostKey: admin only (403 for engineer, enforced in the service); admin succeeds', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux');
    const controller = new StandaloneInventoryController(h.service);
    await expect(controller.updateServer(s.id, { resetHostKey: true }, ENGINEER as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.updateServer(s.id, { resetHostKey: true }, ADMIN as never)).resolves.toMatchObject({ sshHostKeySha256: null });
  });
});
