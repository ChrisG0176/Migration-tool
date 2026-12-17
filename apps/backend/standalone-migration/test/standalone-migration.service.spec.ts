// ProWinTech Migration Suite — standalone-migration service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bull';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { StandaloneMigrationService } from '../src/standalone-migration/standalone-migration.service';
import { hashPlan } from '@pwt-ms/migration-engine';
import { CreateStandalonePlanDto } from '../src/standalone-migration/dto/create-standalone-plan.dto';
import { StandaloneMigrationPlanEntity } from '../src/standalone-migration/entities/standalone-migration-plan.entity';
import { InternalServiceClient } from '@pwt-ms/internal-auth';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    ...overrides,
  } as StandaloneMigrationPlanEntity);

// Shared mock implementations — reset between tests via jest.clearAllMocks()
const mockRepo = {
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
};

const mockQueue = {
  add: jest.fn(),
  getJob: jest.fn(),
};

// Minimal DTO used as a base for most tests
const BASE_DTO: CreateStandalonePlanDto = {
  migrationProjectId: 'proj-1',
  sourceServerId: 'server-src',
  targetType: 'azure',
  targetSpec: { cpu: 4, ramGb: 16, storageGb: 500, os: 'Windows Server 2022' } as any,
};

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('StandaloneMigrationService', () => {
  let service: StandaloneMigrationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StandaloneMigrationService,
        {
          provide: getRepositoryToken(StandaloneMigrationPlanEntity),
          useValue: mockRepo,
        },
        {
          provide: getQueueToken('standalone-migration'),
          useValue: mockQueue,
        },
      ],
    }).compile();

    service = module.get<StandaloneMigrationService>(StandaloneMigrationService);
    jest.clearAllMocks();
    (service as any).validationClient = { post: jest.fn().mockResolvedValue({ status: 'passed' }) } as unknown as InternalServiceClient;
  });

  // -------------------------------------------------------------------------
  // Sanity
  // -------------------------------------------------------------------------

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // createPlan()
  // -------------------------------------------------------------------------

  describe('createPlan()', () => {
    it('saves a plan with status "pending" and returns the saved entity', async () => {
      const saved = makePlan();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      const result = await service.createPlan(BASE_DTO);

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending' }),
      );
      expect(mockRepo.save).toHaveBeenCalledWith(saved);
      expect(result).toBe(saved);
    });

    it('defaults optional numeric / array fields when not provided', async () => {
      const saved = makePlan();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      // Provide only required fields — omit all optional ones
      await service.createPlan({
        migrationProjectId: 'proj-1',
        sourceServerId: 'server-src',
        targetType: 'physical',
        targetSpec: {} as any,
      });

      const arg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(arg.rolesToMigrate).toEqual([]);
      expect(arg.applicationsToMigrate).toEqual([]);
      expect(arg.estimatedDurationMinutes).toBe(0);
      expect(arg.storageRequiredGb).toBe(0);
      expect(arg.networkMapping).toEqual([]);
      // rollbackPlan is not a client-suppliable field — createPlan always
      // derives a sensible default rollback plan from targetType (see
      // buildRollbackPlan); for a non-cloud targetType ('physical') that's
      // the 5-step common plan, never an empty array.
      expect(arg.rollbackPlan).toHaveLength(5);
      expect((arg.rollbackPlan as Array<{ action: string }>)[0].action).toBe(
        'Stop all services on target environment',
      );
      // bandwidthRequiredMbps should be undefined when omitted
      expect(arg.bandwidthRequiredMbps).toBeUndefined();
    });

    it('uses provided optional values when supplied', async () => {
      const saved = makePlan();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({
        ...BASE_DTO,
        rolesToMigrate: ['IIS', 'DNS'],
        applicationsToMigrate: ['App1'],
        estimatedDurationMinutes: 90,
        bandwidthRequiredMbps: 200,
        storageRequiredGb: 1000,
        networkMapping: [{ sourceVlan: 10, targetVlan: 20 } as any],
      });

      const arg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(arg.rolesToMigrate).toEqual(['IIS', 'DNS']);
      expect(arg.applicationsToMigrate).toEqual(['App1']);
      expect(arg.estimatedDurationMinutes).toBe(90);
      expect(arg.bandwidthRequiredMbps).toBe(200);
      expect(arg.storageRequiredGb).toBe(1000);
    });

    // --- buildValidationChecks() branches ---

    it('includes Azure-specific checks for targetType "azure"', async () => {
      const saved = makePlan({ targetType: 'azure' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'azure' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toEqual(
        expect.arrayContaining([
          'Source server is accessible',
          'Azure subscription has sufficient quota',
          'VNet peering configured',
          'Azure Migrate assessment complete',
        ]),
      );
      // No AWS or hypervisor extras
      expect(validationChecks).not.toContain('AWS Application Migration Service ready');
      expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
    });

    it('includes AWS-specific checks for targetType "aws"', async () => {
      const saved = makePlan({ targetType: 'aws' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'aws' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toEqual(
        expect.arrayContaining([
          'Source server is accessible',
          'AWS account has sufficient limits',
          'VPC configured',
          'AWS Application Migration Service ready',
        ]),
      );
      expect(validationChecks).not.toContain('Azure Migrate assessment complete');
      expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
    });

    it('includes hypervisor checks for targetType "vmware"', async () => {
      const saved = makePlan({ targetType: 'vmware' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'vmware' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toEqual(
        expect.arrayContaining([
          'Source server is accessible',
          'Hypervisor host has sufficient resources',
          'Virtual network mapped',
          'Storage datastore/pool accessible',
        ]),
      );
      expect(validationChecks).not.toContain('Azure Migrate assessment complete');
      expect(validationChecks).not.toContain('AWS Application Migration Service ready');
    });

    it('includes hypervisor checks for targetType "hyperv"', async () => {
      const saved = makePlan({ targetType: 'hyperv' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'hyperv' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toEqual(
        expect.arrayContaining([
          'Hypervisor host has sufficient resources',
          'Virtual network mapped',
          'Storage datastore/pool accessible',
        ]),
      );
    });

    it('returns only common checks for targetType "physical"', async () => {
      const saved = makePlan({ targetType: 'physical' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'physical' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      const COMMON_CHECKS = [
        'Source server is accessible',
        'Target environment has sufficient storage',
        'Network connectivity between source and target',
        'Required roles and features are supported on target',
        'License compatibility verified',
      ];
      expect(validationChecks).toEqual(COMMON_CHECKS);
    });

    it('returns only common checks for targetType "datacenter"', async () => {
      const saved = makePlan({ targetType: 'datacenter' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'datacenter' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toContain('Source server is accessible');
      expect(validationChecks).not.toContain('Azure Migrate assessment complete');
      expect(validationChecks).not.toContain('AWS Application Migration Service ready');
      expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
    });

    it('returns only common checks for targetType "gcp"', async () => {
      const saved = makePlan({ targetType: 'gcp' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'gcp' });
      const { validationChecks } = mockRepo.create.mock.calls[0][0] as {
        validationChecks: string[];
      };

      expect(validationChecks).toContain('Source server is accessible');
      expect(validationChecks).not.toContain('Azure Migrate assessment complete');
      expect(validationChecks).not.toContain('AWS Application Migration Service ready');
      expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
    });
  });

  // -------------------------------------------------------------------------
  // executePlan()
  // -------------------------------------------------------------------------

  describe('executePlan()', () => {
    it('sets plan status to "in-progress", saves it, then enqueues the job', async () => {
      const plan = makePlan({ status: 'pending' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockQueue.add.mockResolvedValue({ id: 'job-42' });

      const result = await service.executePlan('plan-1');

      // Status mutation happens before queue.add
      expect(plan.status).toBe('in-progress');
      expect(mockRepo.save).toHaveBeenCalledWith(plan);
      expect(mockQueue.add).toHaveBeenCalledWith(
        'execute-standalone',
        expect.objectContaining({ planId: 'plan-1', executionId: expect.any(String) }),
        { attempts: 1, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } },
      );
      expect(result).toEqual({ jobId: 'job-42' });
    });

    it('returns jobId coerced to string when queue returns a numeric id', async () => {
      const plan = makePlan({ status: 'pending' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      // Bull can return numeric ids
      mockQueue.add.mockResolvedValue({ id: 99 });

      const result = await service.executePlan('plan-1');
      expect(result).toEqual({ jobId: '99' });
    });

    it('carries tenant ownership into the queued execution', async () => {
      const plan = makePlan({ status: 'pending', tenantId: 'tenant-a' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockQueue.add.mockResolvedValue({ id: 'job-tenant' });

      await service.executePlan('plan-1', 'tenant-a');

      expect(mockQueue.add).toHaveBeenCalledWith(
        'execute-standalone',
        expect.objectContaining({ planId: 'plan-1', tenantId: 'tenant-a' }),
        expect.any(Object),
      );
    });

    it('throws NotFoundException when the plan does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.executePlan('non-existent')).rejects.toThrow(NotFoundException);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('throws ConflictException and does not enqueue another job when the plan is already in-progress', async () => {
      const plan = makePlan({ status: 'in-progress' });
      mockRepo.findOne.mockResolvedValue(plan);

      await expect(service.executePlan('plan-1')).rejects.toThrow(ConflictException);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('rejects execution when a configured approval is missing', async () => {
      const plan = makePlan({ status: 'pending' });
      mockRepo.findOne.mockResolvedValue(plan);
      const approvalRepo = { findOne: jest.fn().mockResolvedValue(null) };
      (service as unknown as { approvalRepo: typeof approvalRepo }).approvalRepo = approvalRepo;
      await expect(service.executePlan('plan-1')).rejects.toThrow(/current administrator approval/);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('executes when the stored approval hash matches the plan', async () => {
      const plan = makePlan({ status: 'pending' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(plan);
      const planHash = hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceServerId: plan.sourceServerId, targetType: plan.targetType, targetSpec: plan.targetSpec, rolesToMigrate: plan.rolesToMigrate, applicationsToMigrate: plan.applicationsToMigrate, networkMapping: plan.networkMapping });
      const approvalRepo = { findOne: jest.fn().mockResolvedValue({ planId: plan.id, planHash, approvedAt: new Date() }) };
      (service as unknown as { approvalRepo: typeof approvalRepo }).approvalRepo = approvalRepo;
      await service.executePlan('plan-1');
      expect(mockQueue.add).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // updateStatus()
  // -------------------------------------------------------------------------

  describe('updateStatus()', () => {
    it('mutates plan.status and saves the updated entity', async () => {
      const plan = makePlan({ status: 'pending' });
      const updated = { ...plan, status: 'completed' as any };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(updated);

      const result = await service.updateStatus('plan-1', 'completed' as any);

      expect(plan.status).toBe('completed');
      expect(mockRepo.save).toHaveBeenCalledWith(plan);
      expect(result).toBe(updated);
    });

    it('can transition a plan to "failed" status', async () => {
      const plan = makePlan({ status: 'in-progress' });
      const updated = { ...plan, status: 'failed' as any };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(updated);

      const result = await service.updateStatus('plan-1', 'failed' as any);
      expect(result.status).toBe('failed');
    });

    it('throws NotFoundException when the plan does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateStatus('non-existent', 'completed' as any),
      ).rejects.toThrow(NotFoundException);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // findAll()
  // -------------------------------------------------------------------------

  describe('findAll()', () => {
    it('delegates to repo.find with correct where/order and returns the result', async () => {
      const plans = [makePlan({ id: 'p1' }), makePlan({ id: 'p2' })];
      mockRepo.find.mockResolvedValue(plans);

      const result = await service.findAll('proj-1');

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toBe(plans);
    });

    it('returns an empty array when no plans exist for a project', async () => {
      mockRepo.find.mockResolvedValue([]);

      const result = await service.findAll('proj-empty');
      expect(result).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // findOne()
  // -------------------------------------------------------------------------

  describe('findOne()', () => {
    it('returns the plan when the repository finds it', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);

      const result = await service.findOne('plan-1');

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1' } });
      expect(result).toBe(plan);
    });

    it('throws NotFoundException with the plan id in the message when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('missing-id')).rejects.toThrow(
        new NotFoundException('Standalone migration plan missing-id not found'),
      );
    });

    it('scopes plan lookup to the authenticated tenant', async () => {
      const plan = makePlan({ tenantId: 'tenant-a' });
      mockRepo.findOne.mockResolvedValue(plan);

      await expect(service.findOne('plan-1', 'tenant-a')).resolves.toBe(plan);
      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1', tenantId: 'tenant-a' } });
    });

    it('does not disclose a plan owned by another tenant', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('plan-1', 'tenant-b')).rejects.toThrow(
        new NotFoundException('Standalone migration plan plan-1 not found'),
      );
    });

    it('propagates repository errors', async () => {
      const dbError = new Error('DB connection lost');
      mockRepo.findOne.mockRejectedValue(dbError);

      await expect(service.findOne('plan-1')).rejects.toThrow('DB connection lost');
    });
  });

  // -------------------------------------------------------------------------
  // getJobStatus()
  // -------------------------------------------------------------------------

  describe('getJobStatus()', () => {
    it('returns job state, progress, planId, and no error when job is active', async () => {
      const mockJob = {
        getState: jest.fn().mockResolvedValue('active'),
        progress: jest.fn().mockReturnValue(50),
        data: { planId: 'plan-1' },
        failedReason: null,
      };
      mockQueue.getJob.mockResolvedValue(mockJob);

      const result = await service.getJobStatus('job-1');

      expect(mockQueue.getJob).toHaveBeenCalledWith('job-1');
      expect(result).toEqual({ jobId: 'job-1', status: 'active', progress: 50, planId: 'plan-1', error: undefined });
    });

    it('throws NotFoundException when job is not found', async () => {
      mockQueue.getJob.mockResolvedValue(null);

      await expect(service.getJobStatus('missing')).rejects.toThrow(NotFoundException);
    });

    it('includes failedReason in the error field when the job has failed', async () => {
      const mockJob = {
        getState: jest.fn().mockResolvedValue('failed'),
        progress: jest.fn().mockReturnValue(25),
        data: { planId: 'plan-1' },
        failedReason: 'Pre-validation failed: no connectivity',
      };
      mockQueue.getJob.mockResolvedValue(mockJob);

      const result = await service.getJobStatus('job-err');
      expect(result.status).toBe('failed');
      expect(result.error).toBe('Pre-validation failed: no connectivity');
    });

    it('returns progress 0 when job.progress() is not a number', async () => {
      const mockJob = {
        getState: jest.fn().mockResolvedValue('waiting'),
        progress: jest.fn().mockReturnValue(undefined),
        data: { planId: 'plan-1' },
        failedReason: null,
      };
      mockQueue.getJob.mockResolvedValue(mockJob);

      const result = await service.getJobStatus('job-1');
      expect(result.progress).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // buildRollbackPlan() — tested via createPlan()
  // -------------------------------------------------------------------------

  describe('buildRollbackPlan() via createPlan()', () => {
    it('populates rollbackPlan with at least 5 common steps for physical target', async () => {
      const saved = makePlan({ targetType: 'physical' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'physical' });

      const arg = mockRepo.create.mock.calls[0][0] as { rollbackPlan: Array<{ order: number; action: string; estimatedMinutes: number; responsibleRole: string }> };
      expect(arg.rollbackPlan.length).toBeGreaterThanOrEqual(5);
      expect(arg.rollbackPlan[0]).toMatchObject({ order: 1, action: expect.any(String), estimatedMinutes: expect.any(Number), responsibleRole: expect.any(String) });
      expect(arg.rollbackPlan.find(s => s.action.includes('cloud resources'))).toBeUndefined();
    });

    it('adds a cloud deallocation step (order 6) for azure target', async () => {
      const saved = makePlan({ targetType: 'azure' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'azure' });

      const arg = mockRepo.create.mock.calls[0][0] as { rollbackPlan: Array<{ order: number; action: string; command?: string }> };
      const cloudStep = arg.rollbackPlan.find(s => s.action.includes('cloud resources'));
      expect(cloudStep).toBeDefined();
      expect(cloudStep?.order).toBe(6);
      expect(cloudStep?.command).toContain('az vm deallocate');
    });

    it('adds a cloud deallocation step for aws target without azure command', async () => {
      const saved = makePlan({ targetType: 'aws' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'aws' });

      const arg = mockRepo.create.mock.calls[0][0] as { rollbackPlan: Array<{ order: number; action: string; command?: string }> };
      const cloudStep = arg.rollbackPlan.find(s => s.action.includes('cloud resources'));
      expect(cloudStep).toBeDefined();
      expect(cloudStep?.command).toBeUndefined();
    });

    it('adds a cloud deallocation step for gcp target', async () => {
      const saved = makePlan({ targetType: 'gcp' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'gcp' });

      const arg = mockRepo.create.mock.calls[0][0] as { rollbackPlan: Array<{ order: number; action: string }> };
      expect(arg.rollbackPlan.find(s => s.action.includes('cloud resources'))).toBeDefined();
    });

    it('returns only common steps (no cloud step) for hyperv target', async () => {
      const saved = makePlan({ targetType: 'hyperv' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.createPlan({ ...BASE_DTO, targetType: 'hyperv' });

      const arg = mockRepo.create.mock.calls[0][0] as { rollbackPlan: Array<{ action: string }> };
      expect(arg.rollbackPlan.find(s => s.action.includes('cloud resources'))).toBeUndefined();
      expect(arg.rollbackPlan.length).toBe(5);
    });
  });
});
