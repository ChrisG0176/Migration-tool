import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { JwksService } from '../services/jwks.service';
import {
  INTERNAL_AUTH_VERIFIED,
  INTERNAL_REQUEST_VERIFIER,
  INTERNAL_ROUTE_KEY,
  IS_PUBLIC_KEY,
  ROLES_KEY,
} from '../constants';

const mockVerifyToken = jest.fn();
const mockVerifyIncoming = jest.fn();

function ctxFor(meta: Record<string, unknown>, request: object): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function reflectorFor(meta: Record<string, unknown>): Reflector {
  return { getAllAndOverride: jest.fn((key: string) => meta[key]) } as unknown as Reflector;
}

async function makeJwtGuard(meta: Record<string, unknown>, withVerifier: boolean): Promise<JwtAuthGuard> {
  const providers: any[] = [
    JwtAuthGuard,
    { provide: JwksService, useValue: { verifyToken: mockVerifyToken } },
    { provide: Reflector, useValue: reflectorFor(meta) },
  ];
  if (withVerifier) {
    providers.push({ provide: INTERNAL_REQUEST_VERIFIER, useValue: { verifyIncomingRequest: mockVerifyIncoming } });
  }
  const module = await Test.createTestingModule({ providers }).compile();
  return module.get(JwtAuthGuard);
}

describe('JwtAuthGuard - internal routes (ADR-003)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('internal route with valid HMAC: passes without any JWT and never calls JWKS', async () => {
    mockVerifyIncoming.mockResolvedValue(true);
    const guard = await makeJwtGuard({ [INTERNAL_ROUTE_KEY]: true }, true);
    const req = { headers: {} };
    await expect(guard.canActivate(ctxFor({}, req))).resolves.toBe(true);
    expect(mockVerifyIncoming).toHaveBeenCalledWith(req);
    expect(mockVerifyToken).not.toHaveBeenCalled();
  });

  it('internal route with invalid HMAC: 401 even if a valid user JWT is present', async () => {
    mockVerifyIncoming.mockResolvedValue(false);
    mockVerifyToken.mockResolvedValue({ sub: 'u' });
    const guard = await makeJwtGuard({ [INTERNAL_ROUTE_KEY]: true }, true);
    await expect(
      guard.canActivate(ctxFor({}, { headers: { authorization: 'Bearer a.b.c' } })),
    ).rejects.toThrow(UnauthorizedException);
    expect(mockVerifyToken).not.toHaveBeenCalled();
  });

  it('internal route without a registered verifier fails closed (401)', async () => {
    const guard = await makeJwtGuard({ [INTERNAL_ROUTE_KEY]: true }, false);
    await expect(guard.canActivate(ctxFor({}, { headers: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('@Public() cannot weaken an internal route: HMAC still required', async () => {
    mockVerifyIncoming.mockResolvedValue(false);
    const guard = await makeJwtGuard({ [INTERNAL_ROUTE_KEY]: true, [IS_PUBLIC_KEY]: true }, true);
    await expect(guard.canActivate(ctxFor({}, { headers: {} }))).rejects.toThrow(UnauthorizedException);
    expect(mockVerifyIncoming).toHaveBeenCalled();
  });

  it('normal route still requires a JWT even when the verifier is registered', async () => {
    const guard = await makeJwtGuard({}, true);
    await expect(guard.canActivate(ctxFor({}, { headers: {} }))).rejects.toThrow(UnauthorizedException);
    expect(mockVerifyIncoming).not.toHaveBeenCalled();
  });
});

describe('RolesGuard - internal routes (ADR-003)', () => {
  it('skips role evaluation on an HMAC-verified internal request', async () => {
    const guard = new RolesGuard(reflectorFor({ [INTERNAL_ROUTE_KEY]: true, [ROLES_KEY]: ['admin'] }));
    const req: Record<symbol, unknown> = {};
    Object.defineProperty(req, INTERNAL_AUTH_VERIFIED, { value: true, enumerable: false });
    await expect(guard.canActivate(ctxFor({}, req))).resolves.toBe(true);
  });

  it('rejects an internal request that was not HMAC-verified (fail closed)', async () => {
    const guard = new RolesGuard(reflectorFor({ [INTERNAL_ROUTE_KEY]: true }));
    await expect(guard.canActivate(ctxFor({}, { headers: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('a string "true" marker (e.g. copied from a header) is not accepted', async () => {
    const guard = new RolesGuard(reflectorFor({ [INTERNAL_ROUTE_KEY]: true }));
    const req = { 'pwt-ms.internal-auth.verified': true, headers: { 'x-nf-verified': 'true' } };
    await expect(guard.canActivate(ctxFor({}, req))).rejects.toThrow(UnauthorizedException);
  });
});
