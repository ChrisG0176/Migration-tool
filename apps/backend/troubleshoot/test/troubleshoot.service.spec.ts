import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { TroubleshootService } from '../src/troubleshoot/troubleshoot.service';
import { TroubleshootSessionEntity } from '../src/troubleshoot/entities/troubleshoot-session.entity';
import { KnownIssueEntity } from '../src/troubleshoot/entities/known-issue.entity';

const mockSessionRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
});

const mockKnownIssueRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
});

const mockConfigService = {
  get: jest.fn((key: string) => {
    const values: Record<string, string> = {
      PWT_MS_AI_PROVIDER: 'claude',
      PWT_MS_AI_API_KEY: 'test-key',
      PWT_MS_AI_MODEL: 'claude-sonnet-4-6',
    };
    return values[key];
  }),
};

describe('TroubleshootService', () => {
  let service: TroubleshootService;
  let sessionRepo: jest.Mocked<Repository<TroubleshootSessionEntity>>;
  let knownIssueRepo: jest.Mocked<Repository<KnownIssueEntity>>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TroubleshootService,
        {
          provide: getRepositoryToken(TroubleshootSessionEntity),
          useFactory: mockSessionRepo,
        },
        {
          provide: getRepositoryToken(KnownIssueEntity),
          useFactory: mockKnownIssueRepo,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<TroubleshootService>(TroubleshootService);
    sessionRepo = module.get(getRepositoryToken(TroubleshootSessionEntity));
    knownIssueRepo = module.get(getRepositoryToken(KnownIssueEntity));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createSession', () => {
    it('should create and save a new session', async () => {
      const dto = { projectId: 'proj-1', title: 'Test Issue', description: 'Desc', assetIds: [] };
      const entity = { ...dto, id: 'uuid-1', messages: [], status: 'open' } as unknown as TroubleshootSessionEntity;

      sessionRepo.create.mockReturnValue(entity);
      sessionRepo.save.mockResolvedValue(entity);

      const result = await service.createSession(dto);

      expect(sessionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-1', title: 'Test Issue', status: 'open' }),
      );
      expect(sessionRepo.save).toHaveBeenCalledWith(entity);
      expect(result).toEqual(entity);
    });

    it('defaults description to empty string and assetIds to [] when not provided', async () => {
      const dto = { projectId: 'proj-1', title: 'No Desc' } as any;
      const entity = { ...dto, id: 'uuid-2', messages: [], status: 'open' } as unknown as TroubleshootSessionEntity;
      sessionRepo.create.mockReturnValue(entity);
      sessionRepo.save.mockResolvedValue(entity);

      await service.createSession(dto);

      expect(sessionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ description: '', assetIds: [] }),
      );
    });
  });

  describe('findAllSessions', () => {
    it('should return sessions filtered by projectId', async () => {
      const sessions = [
        { id: 'uuid-1', projectId: 'proj-1' },
        { id: 'uuid-2', projectId: 'proj-1' },
      ] as TroubleshootSessionEntity[];

      sessionRepo.find.mockResolvedValue(sessions);

      const result = await service.findAllSessions('proj-1');

      expect(sessionRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { projectId: 'proj-1' } }),
      );
      expect(result).toEqual(sessions);
    });
  });

  describe('findOneSession', () => {
    it('should return a session when found', async () => {
      const session = { id: 'uuid-1', projectId: 'proj-1' } as TroubleshootSessionEntity;
      sessionRepo.findOne.mockResolvedValue(session);

      const result = await service.findOneSession('uuid-1');

      expect(sessionRepo.findOne).toHaveBeenCalledWith({ where: { id: 'uuid-1' } });
      expect(result).toEqual(session);
    });

    it('should throw NotFoundException when session not found', async () => {
      sessionRepo.findOne.mockResolvedValue(null);

      await expect(service.findOneSession('missing-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('resolveSession', () => {
    it('should set status to resolved and save', async () => {
      const session = {
        id: 'uuid-1',
        status: 'open',
        resolution: null,
        messages: [],
      } as unknown as TroubleshootSessionEntity;

      sessionRepo.findOne.mockResolvedValue(session);
      sessionRepo.save.mockResolvedValue({ ...session, status: 'resolved', resolution: 'Fixed it' } as TroubleshootSessionEntity);

      const result = await service.resolveSession('uuid-1', 'Fixed it');

      expect(result.status).toBe('resolved');
      expect(result.resolution).toBe('Fixed it');
    });
  });

  describe('findAllKnownIssues', () => {
    it('should return all known issues', async () => {
      const issues = [{ id: 'ki-1', symptom: 'Crash on startup' }] as KnownIssueEntity[];
      knownIssueRepo.find.mockResolvedValue(issues);

      const result = await service.findAllKnownIssues();

      expect(knownIssueRepo.find).toHaveBeenCalled();
      expect(result).toEqual(issues);
    });
  });

  describe('createKnownIssue', () => {
    it('should create and save a known issue', async () => {
      const dto = { symptom: 'Network timeout', resolution: 'Increase timeout config', affectedAssetTypes: ['router'], tags: ['network'] };
      const entity = { id: 'ki-2', ...dto } as KnownIssueEntity;

      knownIssueRepo.create.mockReturnValue(entity);
      knownIssueRepo.save.mockResolvedValue(entity);

      const result = await service.createKnownIssue(dto);

      expect(knownIssueRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ symptom: 'Network timeout', resolution: 'Increase timeout config' }),
      );
      expect(result).toEqual(entity);
    });

    it('defaults affectedAssetTypes and tags to [] when not provided', async () => {
      const dto = { symptom: 'Crash', resolution: 'Reboot' } as any;
      const entity = { id: 'ki-3', ...dto, affectedAssetTypes: [], tags: [] } as KnownIssueEntity;
      knownIssueRepo.create.mockReturnValue(entity);
      knownIssueRepo.save.mockResolvedValue(entity);

      await service.createKnownIssue(dto);

      expect(knownIssueRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ affectedAssetTypes: [], tags: [] }),
      );
    });
  });
});
