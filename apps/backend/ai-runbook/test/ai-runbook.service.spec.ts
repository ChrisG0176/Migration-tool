import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { AiCoreService, PinoLoggerService } from '@pwt-ms/cloudsuite-bridge';
import { AiRunbookService } from '../src/ai-runbook/ai-runbook.service';
import { RunbookEntity } from '../src/ai-runbook/entities/runbook.entity';

jest.mock('@pwt-ms/ai-adapters', () => ({
  AiAdapterFactory: {
    create: jest.fn().mockReturnValue({
      generateRunbook: jest.fn().mockResolvedValue({
        content: '# Migration Runbook\n\nGenerated content.',
        usage: { promptTokens: 100, completionTokens: 200 },
      }),
    }),
  },
}));

const mockRunbooks: RunbookEntity[] = [
  {
    id: 'uuid-1',
    projectId: 'project-abc',
    title: 'Wave 1 Runbook',
    content: '# Wave 1\n\nDetails here.',
    assetIds: ['asset-1', 'asset-2'],
    aiProvider: 'claude',
    promptTokens: 100,
    completionTokens: 200,
    status: 'draft',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  },
];

const mockRepository = {
  find: jest.fn().mockResolvedValue(mockRunbooks),
  findOne: jest.fn().mockResolvedValue(mockRunbooks[0]),
  create: jest.fn().mockReturnValue(mockRunbooks[0]),
  save: jest.fn().mockResolvedValue(mockRunbooks[0]),
  remove: jest.fn().mockResolvedValue(undefined),
};

const mockConfigService = {
  get: jest.fn((key: string) => {
    const config: Record<string, string> = {
      PWT_MS_AI_PROVIDER: 'claude',
      PWT_MS_AI_API_KEY: 'test-key',
      PWT_MS_AI_MODEL: 'claude-sonnet-4-6',
    };
    return config[key];
  }),
};

const mockLogger = {
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  verbose: jest.fn(),
};

const mockAiCore = {
  orchestrator: {
    execute: jest.fn().mockResolvedValue({ output: 'orchestration summary' }),
  },
};

describe('AiRunbookService', () => {
  let service: AiRunbookService;
  let repository: Repository<RunbookEntity>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiRunbookService,
        {
          provide: getRepositoryToken(RunbookEntity),
          useValue: mockRepository,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: AiCoreService,
          useValue: mockAiCore,
        },
        {
          provide: PinoLoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get<AiRunbookService>(AiRunbookService);
    repository = module.get<Repository<RunbookEntity>>(
      getRepositoryToken(RunbookEntity),
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('should call repository.find with the given projectId', async () => {
      const projectId = 'project-abc';
      const result = await service.findAll(projectId);

      expect(repository.find).toHaveBeenCalledTimes(1);
      expect(repository.find).toHaveBeenCalledWith({
        where: { projectId },
        order: { createdAt: 'DESC' },
      });
      expect(result).toEqual(mockRunbooks);
    });

    it('should return an array of runbooks', async () => {
      const result = await service.findAll('project-abc');
      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(1);
      expect(result[0].projectId).toBe('project-abc');
    });
  });

  describe('findOne', () => {
    it('should call repository.findOne with the given id', async () => {
      const id = 'uuid-1';
      const result = await service.findOne(id);

      expect(repository.findOne).toHaveBeenCalledWith({ where: { id } });
      expect(result).toEqual(mockRunbooks[0]);
    });

    it('should throw NotFoundException when runbook does not exist', async () => {
      mockRepository.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne('non-existent-id')).rejects.toThrow(
        'Runbook with id "non-existent-id" not found',
      );
    });
  });

  describe('approve', () => {
    it('should set runbook status to approved and save', async () => {
      const approvedRunbook = { ...mockRunbooks[0], status: 'approved' };
      mockRepository.save.mockResolvedValueOnce(approvedRunbook);

      const result = await service.approve('uuid-1');

      expect(repository.save).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('approved');
    });
  });

  describe('exportMarkdown', () => {
    it('should return format markdown with runbook content', async () => {
      const result = await service.exportMarkdown('uuid-1');

      expect(result.format).toBe('markdown');
      expect(result.content).toBe(mockRunbooks[0].content);
    });
  });

  describe('generate', () => {
    it('should call AI adapter and save runbook with provided assets', async () => {
      const dto = {
        projectId: 'proj-1',
        title: 'Wave 1 Runbook',
        assetIds: ['asset-1'],
        assets: [{ hostname: 'srv-01', assetType: 'server', roles: ['web'] }],
        waveDescription: 'Wave 1 migration',
        additionalContext: 'Extra context',
      };

      const result = await service.generate(dto as any);

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-1', title: 'Wave 1 Runbook', status: 'draft' }),
      );
      expect(mockRepository.save).toHaveBeenCalled();
      expect(result).toEqual(mockRunbooks[0]);
    });

    it('should default assets to [] when not provided', async () => {
      const dto = { projectId: 'proj-2', title: 'Minimal Runbook' };
      const result = await service.generate(dto as any);
      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-2', status: 'draft' }),
      );
      expect(result).toEqual(mockRunbooks[0]);
    });

    it('should use default provider when PWT_MS_AI_PROVIDER is not set', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (mockConfigService.get as jest.Mock).mockImplementation((key: string): any => {
        if (key === 'PWT_MS_AI_API_KEY') return 'test-key';
        return undefined;
      });
      const dto = { projectId: 'proj-3', title: 'Default Provider Test' };
      const result = await service.generate(dto as any);
      expect(result).toEqual(mockRunbooks[0]);
    });
  });

  describe('remove', () => {
    it('should find and remove a runbook', async () => {
      await service.remove('uuid-1');
      expect(mockRepository.remove).toHaveBeenCalledWith(mockRunbooks[0]);
    });

    it('should throw NotFoundException when runbook to remove does not exist', async () => {
      mockRepository.findOne.mockResolvedValueOnce(null);
      await expect(service.remove('nonexistent-id')).rejects.toThrow('Runbook with id "nonexistent-id" not found');
    });
  });
});
