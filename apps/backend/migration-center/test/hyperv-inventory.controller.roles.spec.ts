// packages/logger pulls uuid (incomplete local install); only the DI token is needed here (via @pwt-ms/audit).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
// M0-07 / ADR-011 / M1-06: RBAC metadata on every mutating handler of HyperVInventoryController.
// viewer = read-only; engineer = register/update/test/discover; admin = engineer + delete.
// RolesGuard grants access if the user has ANY listed role, so 'admin' is listed explicitly.
// Matrix mirrored in docs/implementation/PRODUCTION_READINESS.md.
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '@pwt-ms/auth-guard';
import { HyperVInventoryController } from '../src/hyperv-inventory/hyperv-inventory.controller';

const MUTATING = new Set<RequestMethod>([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

const EXPECTED_ROLES: Record<string, string[]> = {
  registerHost: ['admin', 'engineer'],
  updateHost: ['admin', 'engineer'],
  deleteHost: ['admin'],
  testConnection: ['admin', 'engineer'],
  discoverHost: ['admin', 'engineer'],
  discover: ['admin', 'engineer'],
  discoverSync: ['admin', 'engineer'],
};

describe('HyperVInventoryController RBAC (M0-07, M1-06)', () => {
  const reflector = new Reflector();
  const proto = HyperVInventoryController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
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

  it('host delete is admin-only', () => {
    expect(reflector.get<string[]>(ROLES_KEY, proto.deleteHost!)).toEqual(['admin']);
  });

  it('read handlers stay open to every authenticated role', () => {
    expect(reads.sort()).toEqual(['getClusters', 'getHost', 'getRun', 'getVm', 'listHosts', 'listRuns', 'listSwitches', 'listVms']);
    for (const name of reads) {
      expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toBeUndefined();
    }
  });

  it('no class-level role restriction overrides handler roles', () => {
    expect(reflector.get<string[]>(ROLES_KEY, HyperVInventoryController)).toBeUndefined();
  });
});
