import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { JwksService } from '../services/jwks.service';
import { IS_PUBLIC_KEY } from '../constants';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';

const mockVerifyToken = jest.fn();
const mockGetAllAndOverride = jest.fn();

const mockJwksService = { verifyToken: mockVerifyToken } as unknown as JwksService;
const mockReflector = { getAllAndOverride: mockGetAllAndOverride } as unknown as Reflector;

function makeContext(opts: {
  authorization?: string;
  isPublic?: boolean;
  handler?: object;
  cls?: object;
}): ExecutionContext {
  mockGetAllAndOverride.mockImplementation((key: string) => {
    if (key === IS_PUBLIC_KEY) return opts.isPublic ?? false;
    return undefined;
  });
  return {
    getHandler: () => opts.handler ?? {},
    getClass: () => opts.cls ?? {},
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: opts.authorization },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        { provide: JwksService, useValue: mockJwksService },
        { provide: Reflector, useValue: mockReflector },
      ],
    }).compile();
    guard = module.get<JwtAuthGuard>(JwtAuthGuard);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow access to @Public() routes without a token', async () => {
    const ctx = makeContext({ isPublic: true });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(mockVerifyToken).not.toHaveBeenCalled();
  });

  it('should throw UnauthorizedException when Authorization header is missing', async () => {
    const ctx = makeContext({ isPublic: false });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when Authorization header is not Bearer', async () => {
    const ctx = makeContext({ authorization: 'Basic dXNlcjpwYXNz', isPublic: false });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when token verification fails', async () => {
    mockVerifyToken.mockRejectedValueOnce(new UnauthorizedException('Invalid token'));
    const ctx = makeContext({ authorization: 'Bearer bad.token.here', isPublic: false });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should set request.user and return true for valid token', async () => {
    const payload: JwtPayload = {
      sub: 'user-123',
      email: 'test@example.com',
      realm_access: { roles: ['engineer'] },
    };
    mockVerifyToken.mockResolvedValueOnce(payload);

    const request: { headers: { authorization: string }; user?: JwtPayload } = {
      headers: { authorization: 'Bearer valid.jwt.token' },
    };
    const ctx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    mockGetAllAndOverride.mockReturnValue(false);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toEqual(payload);
  });
});
