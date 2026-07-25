import { Test, TestingModule } from '@nestjs/testing';
import { StandaloneMigrationController } from '../src/standalone-migration/standalone-migration.controller';
import { StandaloneMigrationService } from '../src/standalone-migration/standalone-migration.service';
import { CreateStandalonePlanDto } from '../src/standalone-migration/dto/create-standalone-plan.dto';
import { StandaloneMigrationPlanEntity } from '../src/standalone-migration/entities/standalone-migration-plan.entity';

const mockStandaloneMigrationService = {
  createPlan: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  executePlan: jest.fn(),
  updateStatus: jest.fn(),
};

const makePlan = (overrides: Partial<StandaloneMigrationPlanEntity> = {}): StandaloneMigrationPlanEntity =>
  ({
    id: 'plan-1',
    migrationProjectId: 'proj-1',
    sourceServerId: 'server-src',
    targetType: 'azure',
    targetSpec: { cpu: 4, ramGb: 16, storageGb: 500, os: 'Windows Server 2022' } as any,
    rolesToMigrate: [],
    applicationsToMigrate: [],
    estimatedDurationMinutes: 120,
    bandwidthRequiredMbps: 100,
    storageRequiredGb: 500,
    networkMapping: [],
    validationChecks: [],
    rollbackPlan: [],
    status: 'pending',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as StandaloneMigrationPlanEntity);

const BASE_DTO: CreateStandalonePlanDto = {
  migrationProjectId: 'proj-1',
  sourceServerId: 'server-src',
  targetType: 'azure',
  targetSpec: { cpu: 4, ramGb: 16, storageGb: 500, os: 'Windows Server 2022' } as any,
};

describe('StandaloneMigrationController', () => {
  let controller: StandaloneMigrationController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [StandaloneMigrationController],
      providers: [
        { provide: StandaloneMigrationService, useValue: mockStandaloneMigrationService },
      ],
    }).compile();
    controller = module.get<StandaloneMigrationController>(StandaloneMigrationController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('createPlan()', () => {
    it('delegates dto to service and returns created plan', async () => {
      const plan = makePlan();
      mockStandaloneMigrationService.createPlan.mockResolvedValue(plan);

      const result = await controller.createPlan(BASE_DTO);

      expect(mockStandaloneMigrationService.createPlan).toHaveBeenCalledWith(BASE_DTO);
      expect(result).toBe(plan);
    });
  });

  describe('findAll()', () => {
    it('returns all plans for a migrationProjectId', async () => {
      const plans = [makePlan({ id: 'p1' }), makePlan({ id: 'p2' })];
      mockStandaloneMigrationService.findAll.mockResolvedValue(plans);

      const result = await controller.findAll('proj-1');

      expect(mockStandaloneMigrationService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(plans);
    });

    it('returns empty array when no plans exist', async () => {
      mockStandaloneMigrationService.findAll.mockResolvedValue([]);
      expect(await controller.findAll('proj-empty')).toEqual([]);
    });
  });

  describe('findOne()', () => {
    it('returns the plan for a given id', async () => {
      const plan = makePlan();
      mockStandaloneMigrationService.findOne.mockResolvedValue(plan);

      const result = await controller.findOne('plan-1');

      expect(mockStandaloneMigrationService.findOne).toHaveBeenCalledWith('plan-1');
      expect(result).toBe(plan);
    });
  });

  describe('execute()', () => {
    it('calls executePlan and returns jobId', async () => {
      mockStandaloneMigrationService.executePlan.mockResolvedValue({ jobId: 'job-99' });

      const result = await controller.execute('plan-1');

      expect(mockStandaloneMigrationService.executePlan).toHaveBeenCalledWith('plan-1');
      expect(result).toEqual({ jobId: 'job-99' });
    });
  });

  describe('updateStatus()', () => {
    it('calls updateStatus with id and status, returns updated plan', async () => {
      const updated = makePlan({ status: 'completed' as any });
      mockStandaloneMigrationService.updateStatus.mockResolvedValue(updated);

      const result = await controller.updateStatus('plan-1', { status: 'completed' } as any);

      expect(mockStandaloneMigrationService.updateStatus).toHaveBeenCalledWith('plan-1', 'completed');
      expect(result).toBe(updated);
    });

    it('handles "failed" status transition', async () => {
      const updated = makePlan({ status: 'failed' as any });
      mockStandaloneMigrationService.updateStatus.mockResolvedValue(updated);

      const result = await controller.updateStatus('plan-1', { status: 'failed' } as any);
      expect(result.status).toBe('failed');
    });
  });
});
