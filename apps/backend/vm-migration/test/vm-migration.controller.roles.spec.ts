import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '@pwt-ms/auth-guard';
import { VmMigrationController } from '../src/vm-migration/vm-migration.controller';

describe('VmMigrationController RBAC', () => {
  const reflector = new Reflector();
  const proto = VmMigrationController.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;

  it.each([
    ['create', ['admin', 'engineer']],
    ['updateStatus', ['admin', 'engineer']],
  ])('%s requires admin or engineer', (handler, roles) => {
    expect(reflector.get<string[]>(ROLES_KEY, proto[handler]!)).toEqual(roles);
  });

  it('does not leave mutating handlers open to unqualified authenticated callers', () => {
    const mutating = Object.getOwnPropertyNames(proto).filter((name) => {
      const method = proto[name]!;
      return Reflect.hasMetadata(METHOD_METADATA, method) &&
        [RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE].includes(
          Reflect.getMetadata(METHOD_METADATA, method),
        );
    });

    for (const handler of mutating) {
      expect(reflector.get<string[]>(ROLES_KEY, proto[handler]!)).toEqual(['admin', 'engineer']);
    }
  });
});
