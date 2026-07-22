import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InternalAuthGuard } from '../internal-auth.guard';
import { InternalAuthService } from '../internal-auth.service';
import { IS_INTERNAL_ROUTE_KEY } from '../internal-auth.constants';

function makeContext(isInternal: boolean, headers: Record<string, string> = {}, body = {}) {
  return {
    getHandler: () => ({ name: 'testHandler' }),
    getClass: () => ({ name: 'TestController' }),
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', path: '/test', headers, body }),
    }),
  } as unknown as ExecutionContext;
}

describe('InternalAuthGuard', () => {
  let guard: InternalAuthGuard;
  let reflector: Reflector;
  let internalAuth: InternalAuthService;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
    internalAuth = { verifyRequest: jest.fn() } as unknown as InternalAuthService;
    guard = new InternalAuthGuard(internalAuth, reflector);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow non-internal routes without checking headers', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    const ctx = makeContext(false);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(internalAuth.verifyRequest).not.toHaveBeenCalled();
  });

  it('should allow internal routes with valid HMAC signature', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyRequest as jest.Mock).mockReturnValue(true);
    const ctx = makeContext(true);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('should throw UnauthorizedException for invalid signature', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyRequest as jest.Mock).mockReturnValue(false);
    const ctx = makeContext(true);
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('should pass method, path, and body to verifyRequest', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyRequest as jest.Mock).mockReturnValue(true);
    const headers = { 'x-nf-signature': 'abc' };
    const body = { key: 'value' };
    const ctx = {
      getHandler: () => ({ name: 'h' }),
      getClass: () => ({ name: 'C' }),
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', path: '/api/data', headers, body }),
      }),
    } as unknown as ExecutionContext;
    guard.canActivate(ctx);
    expect(internalAuth.verifyRequest).toHaveBeenCalledWith(
      'POST',
      '/api/data',
      JSON.stringify(body),
      headers,
    );
  });

  it('should check IS_INTERNAL_ROUTE_KEY metadata on handler and class', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    const ctx = makeContext(false);
    guard.canActivate(ctx);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(
      IS_INTERNAL_ROUTE_KEY,
      expect.arrayContaining([expect.any(Object)]),
    );
  });
});
