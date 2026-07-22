import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { AuthService } from '../src/auth/auth.service';
import { UserProfileEntity } from '../src/auth/entities/user-profile.entity';

/** Minimal mock repository — only the methods used by AuthService */
const mockUserProfileRepo = (): Partial<Record<keyof Repository<UserProfileEntity>, jest.Mock>> => ({
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
});

const mockConfigService = (): Partial<ConfigService> => ({
  getOrThrow: jest.fn((key: string) => {
    const cfg: Record<string, string> = {
      PWT_MS_KEYCLOAK_JWKS_URI: 'http://localhost:8080/realms/pwt-migration/protocol/openid-connect/certs',
      PWT_MS_KEYCLOAK_ISSUER: 'http://localhost:8080/realms/pwt-migration',
    };
    if (!(key in cfg)) throw new Error(`Config key "${key}" not found`);
    return cfg[key];
  }),
});

describe('AuthService', () => {
  let service: AuthService;
  let repo: jest.Mocked<Pick<Repository<UserProfileEntity>, 'find' | 'findOne' | 'create' | 'save'>>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: getRepositoryToken(UserProfileEntity),
          useValue: mockUserProfileRepo(),
        },
        {
          provide: ConfigService,
          useValue: mockConfigService(),
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    repo = module.get(getRepositoryToken(UserProfileEntity));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAllUsers', () => {
    it('calls repo.find() and returns the result', async () => {
      const profiles: UserProfileEntity[] = [
        {
          id: 'sub-uuid-001',
          email: 'alice@example.com',
          displayName: 'Alice',
          locale: 'en',
          role: 'engineer',
          projectIds: [],
          lastLoginAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      (repo.find as jest.Mock).mockResolvedValueOnce(profiles);

      const result = await service.findAllUsers();

      expect(repo.find).toHaveBeenCalledTimes(1);
      expect(result).toStrictEqual(profiles);
    });

    it('returns an empty array when no users exist', async () => {
      (repo.find as jest.Mock).mockResolvedValueOnce([]);

      const result = await service.findAllUsers();

      expect(repo.find).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(0);
    });
  });
});
