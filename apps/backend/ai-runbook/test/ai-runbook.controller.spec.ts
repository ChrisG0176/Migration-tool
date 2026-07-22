import { Test, TestingModule } from '@nestjs/testing';
import { AiRunbookController } from '../src/ai-runbook/ai-runbook.controller';
import { AiRunbookService } from '../src/ai-runbook/ai-runbook.service';
import { RunbookEntity } from '../src/ai-runbook/entities/runbook.entity';

const mockService = {
  generate: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  approve: jest.fn(),
  remove: jest.fn(),
  exportMarkdown: jest.fn(),
};

const makeRunbook = (overrides: Partial<RunbookEntity> = {}): RunbookEntity =>
  ({
    id: 'runbook-1',
    projectId: 'proj-1',
    title: 'Test Runbook',
    status: 'draft',
    steps: [],
    ...overrides,
  } as unknown as RunbookEntity);

describe('AiRunbookController', () => {
  let controller: AiRunbookController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AiRunbookController],
      providers: [{ provide: AiRunbookService, useValue: mockService }],
    }).compile();
    controller = module.get<AiRunbookController>(AiRunbookController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return status ok for ai-runbook service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('ai-runbook');
      expect(typeof result.timestamp).toBe('string');
    });
  });

  describe('generate()', () => {
    it('should delegate to service.generate', async () => {
      const dto = { projectId: 'proj-1', migrationWaveId: 'wave-1', aiBackend: 'openai' as const };
      const runbook = makeRunbook();
      mockService.generate.mockResolvedValue(runbook);
      const result = await controller.generate(dto as any);
      expect(mockService.generate).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('runbook-1');
    });
  });

  describe('findAll()', () => {
    it('should return all runbooks for a project', async () => {
      const runbooks = [makeRunbook(), makeRunbook({ id: 'runbook-2' })];
      mockService.findAll.mockResolvedValue(runbooks);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return a runbook by ID', async () => {
      mockService.findOne.mockResolvedValue(makeRunbook());
      const result = await controller.findOne('runbook-1');
      expect(mockService.findOne).toHaveBeenCalledWith('runbook-1');
      expect(result.id).toBe('runbook-1');
    });
  });

  describe('approve()', () => {
    it('should approve a runbook', async () => {
      mockService.approve.mockResolvedValue(makeRunbook({ status: 'approved' as any }));
      const result = await controller.approve('runbook-1');
      expect(mockService.approve).toHaveBeenCalledWith('runbook-1');
      expect(result.status).toBe('approved');
    });
  });

  describe('remove()', () => {
    it('should delete a runbook', async () => {
      mockService.remove.mockResolvedValue(undefined);
      await controller.remove('runbook-1');
      expect(mockService.remove).toHaveBeenCalledWith('runbook-1');
    });
  });

  describe('exportMarkdown()', () => {
    it('should return export data', async () => {
      mockService.exportMarkdown.mockResolvedValue({ format: 'markdown', content: '# Runbook' });
      const result = await controller.exportMarkdown('runbook-1');
      expect(mockService.exportMarkdown).toHaveBeenCalledWith('runbook-1');
      expect(result.format).toBe('markdown');
    });
  });
});
