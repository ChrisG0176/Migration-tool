import { Test, TestingModule } from '@nestjs/testing';
import { MigrationController } from '../src/migration/migration.controller';
import { MigrationService } from '../src/migration/migration.service';

const mockService = {
  createWave: jest.fn(),
  listWaves: jest.fn(),
  getWave: jest.fn(),
  updateStatus: jest.fn(),
  getSequence: jest.fn(),
  generateChecklist: jest.fn(),
  updateChecklistItem: jest.fn(),
  getBoard: jest.fn(),
  getRollbackSteps: jest.fn(),
};

describe('MigrationController', () => {
  let controller: MigrationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MigrationController],
      providers: [{ provide: MigrationService, useValue: mockService }],
    }).compile();
    controller = module.get<MigrationController>(MigrationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return status ok for migration service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('migration');
    });
  });

  describe('createWave()', () => {
    it('should create a migration wave', async () => {
      const dto = { projectId: 'proj-1', waveNumber: 1, name: 'Wave 1' };
      const wave = { id: 'wave-1', ...dto, status: 'planned' };
      mockService.createWave.mockResolvedValue(wave);
      const result = await controller.createWave(dto as any);
      expect(mockService.createWave).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('wave-1');
    });
  });

  describe('listWaves()', () => {
    it('should return waves for a project', async () => {
      const waves = [{ id: 'wave-1' }, { id: 'wave-2' }];
      mockService.listWaves.mockResolvedValue(waves);
      const result = await controller.listWaves('proj-1');
      expect(mockService.listWaves).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });

  describe('getWave()', () => {
    it('should return a wave by ID', async () => {
      mockService.getWave.mockResolvedValue({ id: 'wave-1' });
      const result = await controller.getWave('wave-1');
      expect(mockService.getWave).toHaveBeenCalledWith('wave-1');
      expect(result.id).toBe('wave-1');
    });
  });

  describe('updateStatus()', () => {
    it('should update wave status', async () => {
      mockService.updateStatus.mockResolvedValue({ id: 'wave-1', status: 'in-progress' });
      const result = await controller.updateStatus('wave-1', { status: 'in-progress' });
      expect(mockService.updateStatus).toHaveBeenCalledWith('wave-1', 'in-progress');
      expect(result.status).toBe('in-progress');
    });
  });

  describe('getSequence()', () => {
    it('should return asset sequence for a wave', async () => {
      mockService.getSequence.mockResolvedValue({ sequence: ['a1', 'a2'], count: 2 });
      const result = await controller.getSequence('wave-1');
      expect(result.count).toBe(2);
    });
  });

  describe('generateChecklist()', () => {
    it('should generate checklist for a wave', async () => {
      mockService.generateChecklist.mockResolvedValue([]);
      await controller.generateChecklist('wave-1');
      expect(mockService.generateChecklist).toHaveBeenCalledWith('wave-1');
    });
  });

  describe('updateChecklistItem()', () => {
    it('derives completedBy from the caller\'s own JWT rather than the request body', async () => {
      const updated = { id: 'item-1', status: 'pass' };
      mockService.updateChecklistItem.mockResolvedValue(updated);
      const result = await controller.updateChecklistItem(
        'item-1',
        { status: 'pass' } as any,
        { sub: 'user-1', email: 'alice@example.com' } as any,
      );
      expect(mockService.updateChecklistItem).toHaveBeenCalledWith('item-1', {
        status: 'pass',
        completedBy: 'alice@example.com',
      });
      expect(result).toMatchObject({ id: 'item-1' });
    });

    it('falls back to the JWT subject when there is no email claim', async () => {
      mockService.updateChecklistItem.mockResolvedValue({});
      await controller.updateChecklistItem('item-1', { status: 'fail' } as any, { sub: 'user-1' } as any);
      expect(mockService.updateChecklistItem).toHaveBeenCalledWith('item-1', {
        status: 'fail',
        completedBy: 'user-1',
      });
    });
  });

  describe('getBoard()', () => {
    it('should return Kanban board for a project', async () => {
      const board = { projectId: 'proj-1', columns: {} };
      mockService.getBoard.mockResolvedValue(board);
      const result = await controller.getBoard('proj-1');
      expect(mockService.getBoard).toHaveBeenCalledWith('proj-1');
      expect(result.projectId).toBe('proj-1');
    });
  });

  describe('rollback()', () => {
    it('should return rollback steps for a wave', async () => {
      const steps = { waveId: 'wave-1', steps: [] };
      mockService.getRollbackSteps.mockResolvedValue(steps);
      const result = await controller.rollback('wave-1');
      expect(mockService.getRollbackSteps).toHaveBeenCalledWith('wave-1');
      expect(result.waveId).toBe('wave-1');
    });
  });
});
