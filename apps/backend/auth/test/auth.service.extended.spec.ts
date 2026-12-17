jest.mock('jsonwebtoken');
jest.mock('jwks-rsa');

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { AuthService } from '../src/auth/auth.service';
import type { KeycloakRoleAdmin } from '../src/auth/keycloak-role-admin.service';

// For jwks-rsa (CJS module that exports a factory function), the auto-mock IS the
// jest.fn() itself. jwksClient.default in the service resolves to this same fn.
const mockJwksFactory = jest.requireMock('jwks-rsa') as jest.Mock;
import { UserProfileEntity } from '../src/auth/entities/user-profile.entity';

// The service now builds its JWKS client once in onModuleInit() (see auth.service.ts)
// instead of per validateToken() call, so tests configure behavior on this single,
// stable client instance rather than swapping the whole client out per test.
const mockClient = { getSigningKey: jest.fn() };

const makeProfile = (overrides: Partial<UserProfileEntity> = {}): UserProfileEntity =>
  ({
    id: 'sub-001',
    email: 'alice@example.com',
    displayName: 'Alice',
    locale: 'en',
    role: 'engineer',
    projectIds: [],
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as UserProfileEntity);

const makeRepo = () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn((v: unknown) => v),
  save: jest.fn((v: unknown) => Promise.resolve(v)),
});

const makeConfig = () => ({
  get: jest.fn((key: string) => key === 'PWT_MS_KEYCLOAK_AUDIENCE' ? 'pwt-migration-api' : undefined),
  getOrThrow: jest.fn((key: string) => {
    const m: Record<string, string> = {
      PWT_MS_KEYCLOAK_JWKS_URI: 'http://keycloak:8080/realms/pwt-migration/protocol/openid-connect/certs',
      PWT_MS_KEYCLOAK_ISSUER: 'http://keycloak:8080/realms/pwt-migration',
    };
    if (!(key in m)) throw new Error(`Config key "${key}" not found`);
    return m[key];
  }),
});

describe('AuthService (extended)', () => {
  let service: AuthService;
  let repo: ReturnType<typeof makeRepo>;
  let roleAdmin: jest.Mocked<KeycloakRoleAdmin>;

  beforeEach(async () => {
    repo = makeRepo();
    roleAdmin = { assignRealmRole: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getRepositoryToken(UserProfileEntity), useValue: repo },
        { provide: ConfigService, useFactory: makeConfig },
        { provide: 'KeycloakRoleAdmin', useValue: roleAdmin },
      ],
    }).compile();
    service = new AuthService(repo as never, makeConfig() as never, roleAdmin);
    jest.clearAllMocks();
    mockJwksFactory.mockReturnValue(mockClient);
    service.onModuleInit();
  });

  describe('validateToken()', () => {
    it('requires the configured audience and RS256 algorithm', async () => {
      const payload = { sub: 'user-1' };
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, _k: unknown, options: { algorithms: string[]; issuer: string; audience: string; clockTolerance: number }, cb: (e: null, d: typeof payload) => void) => {
          expect(options).toEqual(expect.objectContaining({
            algorithms: ['RS256'],
            issuer: 'http://keycloak:8080/realms/pwt-migration',
            audience: 'pwt-migration-api',
            clockTolerance: 30,
          }));
          cb(null, payload);
        },
      );
      await expect(service.validateToken('audience-checked.token')).resolves.toEqual(payload);
    });

    it('resolves with decoded payload on success', async () => {
      const payload = { sub: 'user-1', iss: 'http://keycloak:8080/realms/pwt-migration' };
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, _k: unknown, _o: unknown, cb: (e: null, d: typeof payload) => void) => cb(null, payload),
      );
      const result = await service.validateToken('valid.jwt.token');
      expect(result).toEqual(payload);
    });

    it('rejects with UnauthorizedException when jwt.verify errors', async () => {
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, _k: unknown, _o: unknown, cb: (e: Error, d: null) => void) =>
          cb(new Error('invalid signature'), null),
      );
      await expect(service.validateToken('bad.token')).rejects.toThrow(UnauthorizedException);
    });

    it('rejects with UnauthorizedException when decoded payload is falsy', async () => {
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, _k: unknown, _o: unknown, cb: (e: null, d: undefined) => void) => cb(null, undefined),
      );
      await expect(service.validateToken('empty.payload')).rejects.toThrow(UnauthorizedException);
    });

    it('rejects when JWT header has no kid (covers getKey if-branch)', async () => {
      // No-kid path returns early before client.getSigningKey — no need to mock jwksClient.default
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          // Call getKey with header missing kid — triggers "No kid" error → mainCb propagates it
          getKeyFn({ alg: 'RS256' }, (err: Error | null) => mainCb(err, null));
        },
      );

      await expect(service.validateToken('no.kid.token')).rejects.toThrow(UnauthorizedException);
    });

    it('rejects when getSigningKey returns an error (covers getSigningKey error branch)', async () => {
      mockClient.getSigningKey.mockImplementation((_kid: string, cb: Function) => cb(new Error('JWKS unavailable'), null));

      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256', kid: 'key-1' }, (err: Error | null) => mainCb(err, null));
        },
      );

      await expect(service.validateToken('jwks.error.token')).rejects.toThrow(UnauthorizedException);
    });

    it('resolves after getSigningKey returns a valid key (covers happy path)', async () => {
      const mockKey = { getPublicKey: jest.fn().mockReturnValue('PEM-public-key') };
      mockClient.getSigningKey.mockImplementation((_kid: string, cb: Function) => cb(null, mockKey));

      const payload = { sub: 'user-1', email: 'alice@example.com' };
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256', kid: 'key-1' }, () => mainCb(null, payload));
        },
      );

      const result = await service.validateToken('valid.full.token');
      expect(result).toEqual(payload);
      expect(mockKey.getPublicKey).toHaveBeenCalled();
    });

    it('reuses the same JWKS client instance across multiple validateToken() calls instead of building a new one each time', async () => {
      const mockKey = { getPublicKey: jest.fn().mockReturnValue('PEM-public-key') };
      mockClient.getSigningKey.mockImplementation((_kid: string, cb: Function) => cb(null, mockKey));
      (jwt.verify as jest.Mock).mockImplementation(
        (_t: string, getKeyFn: Function, _o: unknown, mainCb: Function) => {
          getKeyFn({ alg: 'RS256', kid: 'key-1' }, () => mainCb(null, { sub: 'user-1' }));
        },
      );

      // The client factory (jwksClient.default) was already invoked exactly
      // once by onModuleInit() in beforeEach — validateToken() must not call
      // it again on every request.
      expect(mockJwksFactory).toHaveBeenCalledTimes(1);

      await service.validateToken('token-1');
      await service.validateToken('token-2');

      expect(mockJwksFactory).toHaveBeenCalledTimes(1);
      expect(mockClient.getSigningKey).toHaveBeenCalledTimes(2);
    });
  });

  describe('getOrCreateProfile()', () => {
    it('returns existing profile with updated lastLoginAt', async () => {
      const existing = makeProfile({ lastLoginAt: null });
      repo.findOne.mockResolvedValue(existing);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      const result = await service.getOrCreateProfile('sub-001', 'alice@example.com');

      expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'sub-001' } });
      expect(repo.create).not.toHaveBeenCalled();
      expect(result.lastLoginAt).not.toBeNull();
    });

    it('creates a new profile when sub is not found', async () => {
      repo.findOne.mockResolvedValue(null);
      const newProfile = makeProfile({ id: 'sub-new', role: 'engineer', locale: 'en', projectIds: [] });
      repo.create.mockReturnValue(newProfile);
      repo.save.mockResolvedValue(newProfile);

      const result = await service.getOrCreateProfile('sub-new', 'new@example.com');

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sub-new', email: 'new@example.com', role: 'engineer' }),
      );
      expect(result).toBe(newProfile);
    });
  });

  describe('updateProfile()', () => {
    it('updates displayName and locale when both provided', async () => {
      const profile = makeProfile({ displayName: 'Old', locale: 'en' });
      repo.findOne.mockResolvedValue(profile);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      await service.updateProfile('sub-001', { displayName: 'New', locale: 'de' });

      expect(profile.displayName).toBe('New');
      expect(profile.locale).toBe('de');
      expect(repo.save).toHaveBeenCalled();
    });

    it('updates only displayName when locale omitted', async () => {
      const profile = makeProfile({ displayName: 'Old', locale: 'en' });
      repo.findOne.mockResolvedValue(profile);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      await service.updateProfile('sub-001', { displayName: 'New' });

      expect(profile.displayName).toBe('New');
      expect(profile.locale).toBe('en');
    });

    it('updates only locale when displayName omitted', async () => {
      const profile = makeProfile({ displayName: 'Alice', locale: 'en' });
      repo.findOne.mockResolvedValue(profile);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      await service.updateProfile('sub-001', { locale: 'fr' });

      expect(profile.displayName).toBe('Alice');
      expect(profile.locale).toBe('fr');
    });

    it('throws NotFoundException when user is not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.updateProfile('missing', { displayName: 'X' })).rejects.toThrow(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('updateRole()', () => {
    it('updates the role and saves', async () => {
      const profile = makeProfile({ role: 'engineer' });
      repo.findOne.mockResolvedValue(profile);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      const result = await service.updateRole('sub-001', 'admin');

      expect(profile.role).toBe('admin');
      expect(repo.save).toHaveBeenCalledWith(profile);
      expect(result.role).toBe('admin');
    });

    it('throws NotFoundException when user is not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.updateRole('missing', 'admin')).rejects.toThrow(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('does not mutate the local cache when Keycloak assignment fails', async () => {
      const profile = makeProfile({ role: 'engineer' });
      repo.findOne.mockResolvedValue(profile);
      roleAdmin.assignRealmRole.mockRejectedValue(new Error('Keycloak unavailable'));

      await expect(service.updateRole('sub-001', 'admin')).rejects.toThrow('Keycloak unavailable');
      expect(profile.role).toBe('engineer');
      expect(repo.save).not.toHaveBeenCalled();
    });
  });
});
