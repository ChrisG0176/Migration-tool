import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { RolesGuard } from '../guards/roles.guard';
import { ROLES_KEY } from '../constants';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';

const mockGetAllAndOverride = jest.fn();
const mockReflector = { getAllAndOverride: mockGetAllAndOverride } as unknown as Reflector;

function makeContext(user: Partial<JwtPayload> | undefined, requiredRoles?: string[]): ExecutionContext {
  mockGetAllAndOverride.mockImplementation((key: string) => {
    if (key === ROLES_KEY) return requiredRoles;
    return undefined;
  });
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let guard: RolesGuard;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RolesGuard,
        { provide: Reflector, useValue: mockReflector },
      ],
    }).compile();
    guard = module.get<RolesGuard>(RolesGuard);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow access when no roles are required', async () => {
    const ctx = makeContext({ sub: 'user-1' }, undefined);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('should allow access when user has required role', async () => {
    const ctx = makeContext(
      { sub: 'user-1', realm_access: { roles: ['admin', 'engineer'] } },
      ['engineer'],
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('should allow access when user has any of the required roles', async () => {
    const ctx = makeContext(
      { sub: 'user-1', realm_access: { roles: ['viewer'] } },
      ['admin', 'viewer'],
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('should throw ForbiddenException when user lacks required role', async () => {
    const ctx = makeContext(
      { sub: 'user-1', realm_access: { roles: ['viewer'] } },
      ['admin'],
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should throw ForbiddenException when user has no roles', async () => {
    const ctx = makeContext(
      { sub: 'user-1' },
      ['admin'],
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should throw ForbiddenException when user is undefined', async () => {
    const ctx = makeContext(undefined, ['admin']);
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });
});
