// M0-04 / M0-07 / ADR-011: RBAC metadata on CredentialsController.
// Credential management is admin-only; reading metadata is admin + engineer (never viewer).
// The internal resolve controller is HMAC-only: @InternalRoute, no @Roles, no @Public.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, ROLES_KEY } from '@pwt-ms/auth-guard';
import { IS_INTERNAL_ROUTE_KEY } from '@pwt-ms/internal-auth';
import { CredentialsController } from '../src/credentials/credentials.controller';
import { InternalCredentialsController } from '../src/credentials/internal-credentials.controller';
import { InternalAuditEventsController } from '../src/audit/internal-audit-events.controller';

const EXPECTED_ROLES: Record<string, string[]> = {
  create: ['admin'],
  rotateMasterKey: ['admin'],
  remove: ['admin'],
  list: ['admin', 'engineer'],
  get: ['admin', 'engineer'],
};

function handlers(cls: { prototype: object }): string[] {
  const proto = cls.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter(
    (n) => n !== 'constructor' && Reflect.hasMetadata(METHOD_METADATA, proto[n] as object),
  );
}

describe('CredentialsController RBAC (M0-04)', () => {
  const reflector = new Reflector();
  const proto = CredentialsController.prototype as unknown as Record<string, () => unknown>;

  it('every handler (read and write) is in the role matrix', () => {
    expect(handlers(CredentialsController).sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());
  });

  it.each(Object.entries(EXPECTED_ROLES))('%s requires roles %j', (name, roles) => {
    expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toEqual(roles);
  });

  it('no handler is open to viewer, admin always allowed, none public', () => {
    for (const name of handlers(CredentialsController)) {
      const roles = reflector.get<string[]>(ROLES_KEY, proto[name]!) ?? [];
      expect(roles).not.toContain('viewer');
      expect(roles).toContain('admin');
      expect(reflector.get(IS_PUBLIC_KEY, proto[name]!)).toBeUndefined();
    }
  });

  it('mutating handlers are admin-only', () => {
    for (const name of handlers(CredentialsController)) {
      const method = Reflect.getMetadata(METHOD_METADATA, proto[name]!);
      if ([RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE].includes(method)) {
        expect(reflector.get<string[]>(ROLES_KEY, proto[name]!)).toEqual(['admin']);
      }
    }
  });
});

describe.each([
  ['InternalCredentialsController', InternalCredentialsController, 'internal/credentials'],
  ['InternalAuditEventsController', InternalAuditEventsController, 'internal/audit-events'],
])('%s is an internal route', (_name, cls, path) => {
  const reflector = new Reflector();
  it(`is mounted at ${path} and marked @InternalRoute`, () => {
    expect(Reflect.getMetadata(PATH_METADATA, cls)).toBe(path);
    expect(reflector.get(IS_INTERNAL_ROUTE_KEY, cls)).toBe(true);
  });
  it('has no @Roles and no @Public (class or handler)', () => {
    expect(reflector.get(ROLES_KEY, cls)).toBeUndefined();
    expect(reflector.get(IS_PUBLIC_KEY, cls)).toBeUndefined();
    const proto = cls.prototype as unknown as Record<string, () => unknown>;
    for (const name of handlers(cls)) {
      expect(reflector.get(ROLES_KEY, proto[name]!)).toBeUndefined();
      expect(reflector.get(IS_PUBLIC_KEY, proto[name]!)).toBeUndefined();
    }
  });
});
