import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InternalAuthGuard } from '../internal-auth.guard';
import { InternalAuthService } from '../internal-auth.service';
import { IS_INTERNAL_ROUTE_KEY } from '../internal-auth.constants';

function makeContext(req: object) {
  return {
    getHandler: () => ({ name: 'testHandler' }),
    getClass: () => ({ name: 'TestController' }),
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('InternalAuthGuard', () => {
  let guard: InternalAuthGuard;
  let reflector: Reflector;
  let internalAuth: InternalAuthService;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
    internalAuth = { verifyIncomingRequest: jest.fn() } as unknown as InternalAuthService;
    guard = new InternalAuthGuard(internalAuth, reflector);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow non-internal routes without checking headers', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    expect(await guard.canActivate(makeContext({ method: 'GET', headers: {} }))).toBe(true);
    expect(internalAuth.verifyIncomingRequest).not.toHaveBeenCalled();
  });

  it('should allow internal routes with valid HMAC signature', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyIncomingRequest as jest.Mock).mockResolvedValue(true);
    expect(await guard.canActivate(makeContext({ method: 'GET', headers: {} }))).toBe(true);
  });

  it('should throw UnauthorizedException for invalid signature', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyIncomingRequest as jest.Mock).mockResolvedValue(false);
    await expect(guard.canActivate(makeContext({ method: 'GET', headers: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('should pass the whole request object to verifyIncomingRequest', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(true);
    (internalAuth.verifyIncomingRequest as jest.Mock).mockResolvedValue(true);
    const req = { method: 'POST', originalUrl: '/api/data?x=1', headers: { 'x-nf-signature': 'abc' }, body: { key: 'value' } };
    await guard.canActivate(makeContext(req));
    expect(internalAuth.verifyIncomingRequest).toHaveBeenCalledWith(req);
  });

  it('should check IS_INTERNAL_ROUTE_KEY metadata on handler and class', async () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue(false);
    await guard.canActivate(makeContext({ method: 'GET', headers: {} }));
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(
      IS_INTERNAL_ROUTE_KEY,
      expect.arrayContaining([expect.any(Object)]),
    );
  });
});
