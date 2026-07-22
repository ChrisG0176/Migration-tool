import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { UserProfileEntity } from '../src/auth/entities/user-profile.entity';

const mockAuthService = {
  validateToken: jest.fn(),
  getOrCreateProfile: jest.fn(),
  updateProfile: jest.fn(),
  findAllUsers: jest.fn(),
  updateRole: jest.fn(),
};

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: mockAuthService }],
    }).compile();
    controller = module.get<AuthController>(AuthController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('getHealth()', () => {
    it('returns { status: "ok", service: "auth" }', () => {
      expect(controller.getHealth()).toEqual({ status: 'ok', service: 'auth' });
    });
  });

  describe('validateToken()', () => {
    it('returns decoded payload when service resolves with a payload', async () => {
      const payload = { sub: 'user-uuid-1', email: 'alice@example.com', realm_access: { roles: ['engineer'] } };
      mockAuthService.validateToken.mockResolvedValue(payload);

      const result = await controller.validateToken({ token: 'valid.jwt.token' });

      expect(mockAuthService.validateToken).toHaveBeenCalledWith('valid.jwt.token');
      expect(result).toEqual(payload);
    });

    it('throws UnauthorizedException when service resolves with null/falsy', async () => {
      mockAuthService.validateToken.mockResolvedValue(null);

      await expect(controller.validateToken({ token: 'bad-token' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('propagates UnauthorizedException thrown by service', async () => {
      mockAuthService.validateToken.mockRejectedValue(new UnauthorizedException('Invalid or expired token'));

      await expect(controller.validateToken({ token: 'expired' })).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getProfile()', () => {
    it('calls getOrCreateProfile with sub and email, returns the profile', async () => {
      const profile = { id: 'sub-001', email: 'alice@example.com', role: 'engineer' } as UserProfileEntity;
      mockAuthService.getOrCreateProfile.mockResolvedValue(profile);

      const result = await controller.getProfile('sub-001', 'alice@example.com');

      expect(mockAuthService.getOrCreateProfile).toHaveBeenCalledWith('sub-001', 'alice@example.com');
      expect(result).toBe(profile);
    });
  });

  describe('updateProfile()', () => {
    it('delegates to authService.updateProfile and returns updated entity', async () => {
      const dto = { displayName: 'Alice Smith', locale: 'de' };
      const updated = { id: 'sub-001', displayName: 'Alice Smith', locale: 'de' } as UserProfileEntity;
      mockAuthService.updateProfile.mockResolvedValue(updated);

      const result = await controller.updateProfile('sub-001', dto);

      expect(mockAuthService.updateProfile).toHaveBeenCalledWith('sub-001', dto);
      expect(result).toBe(updated);
    });
  });

  describe('listUsers()', () => {
    it('returns all user profiles from the service', async () => {
      const users = [
        { id: 'u1', email: 'alice@example.com' },
        { id: 'u2', email: 'bob@example.com' },
      ] as UserProfileEntity[];
      mockAuthService.findAllUsers.mockResolvedValue(users);

      const result = await controller.listUsers();

      expect(mockAuthService.findAllUsers).toHaveBeenCalledTimes(1);
      expect(result).toBe(users);
    });

    it('returns an empty array when no users exist', async () => {
      mockAuthService.findAllUsers.mockResolvedValue([]);
      expect(await controller.listUsers()).toEqual([]);
    });
  });

  describe('updateUserRole()', () => {
    it('calls authService.updateRole with userId and role string', async () => {
      const updated = { id: 'sub-001', role: 'admin' } as UserProfileEntity;
      mockAuthService.updateRole.mockResolvedValue(updated);

      const result = await controller.updateUserRole('sub-001', { role: 'admin' });

      expect(mockAuthService.updateRole).toHaveBeenCalledWith('sub-001', 'admin');
      expect(result).toBe(updated);
    });

    it('propagates errors from authService', async () => {
      mockAuthService.updateRole.mockRejectedValue(new Error('DB error'));
      await expect(controller.updateUserRole('missing', { role: 'viewer' })).rejects.toThrow('DB error');
    });
  });
});
