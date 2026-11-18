// M0-07 / ADR-011: RBAC metadata on every mutating handler of ValidationController.
// viewer = read-only; engineer = create/update/discover/plan/run/execute; admin = engineer + delete/approve/cutover.
// RolesGuard grants access if the user has ANY listed role, so 'admin' is listed explicitly.
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '@pwt-ms/auth-guard';
import { ValidationController } from '../src/validation/validation.controller';

const MUTATING = new Set<RequestMethod>([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

const EXPECTED_ROLES: Record<string, string[]> = {
  create: ['admin', 'engineer'],
  bulkCreate: ['admin', 'engineer'],
  run: ['admin', 'engineer'],
  runAll: ['admin', 'engineer'],
  updateResult: ['admin', 'engineer'],
};

describe('ValidationController RBAC (M0-07)', () => {
  const reflector = new Reflector();
  const proto = ValidationController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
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
    for (const name of reads) {
      expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toBeUndefined();
    }
  });

  it('no class-level role restriction overrides handler roles', () => {
    expect(reflector.get<string[]>(ROLES_KEY, ValidationController)).toBeUndefined();
  });
});
