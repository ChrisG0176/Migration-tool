// ProWinTech Migration Suite — hyperv-migration service — unit tests
// Covers all public methods and every branch in HyperVMigrationService.
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bull';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { HyperVMigrationService } from '../src/hyperv-migration/hyperv-migration.service';
import { hashPlan } from '@pwt-ms/migration-engine';
import { HyperVMigrationPlanEntity } from '../src/hyperv-migration/entities/hyperv-migration-plan.entity';
import { CreateHyperVPlanDto } from '../src/hyperv-migration/dto/create-hyperv-plan.dto';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { createHyperVInventorySnapshot } from '../src/hyperv-migration/hyperv-inventory-snapshot';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlan(overrides: Partial<HyperVMigrationPlanEntity> = {}): HyperVMigrationPlanEntity {
  const inventorySnapshot = createHyperVInventorySnapshot({
    sourceHost: { host: { id: 'host-src' }, switches: [] },
    targetHost: { host: { id: 'host-tgt' }, switches: [] },
    vms: [],
  });
  return {
    id: 'plan-1',
    migrationProjectId: 'proj-1',
    sourceHostId: 'host-src',
    targetHostId: 'host-tgt',
    vmIds: ['vm-1', 'vm-2'],
    method: 'live-migration' as any,
    status: 'pending' as any,
    validationChecks: [],
    rollbackPlan: [],
    estimatedDurationMinutes: 60,
    storageMapping: [],
    networkMapping: [],
    inventorySnapshot,
    scheduledStart: undefined,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    ...overrides,
  } as unknown as HyperVMigrationPlanEntity;
}

const BASE_DTO: CreateHyperVPlanDto = {
  migrationProjectId: 'proj-1',
  sourceHostId: 'host-src',
  targetHostId: 'host-tgt',
  vmIds: ['vm-1', 'vm-2'],
  method: 'live-migration' as any,
  estimatedDurationMinutes: 60,
};

// ---------------------------------------------------------------------------
// Mock factories — recreated before each test so clearAllMocks() keeps them clean
// ---------------------------------------------------------------------------

let mockRepo: {
  create: jest.Mock;
  save: jest.Mock;
  find: jest.Mock;
  findOne: jest.Mock;
};

let mockQueue: {
  add: jest.Mock;
};

beforeEach(() => {
  mockRepo = {
    create: jest.fn((v: unknown) => ({ ...(v as object) })),
    save: jest.fn((v: unknown) => Promise.resolve({ id: 'plan-1', ...(v as object) })),
    find: jest.fn(() => Promise.resolve([])),
    findOne: jest.fn(() => Promise.resolve(null)),
  };

  mockQueue = {
    add: jest.fn(() => Promise.resolve({ id: 'job-1' })),
  };
});

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('HyperVMigrationService', () => {
  let service: HyperVMigrationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HyperVMigrationService,
        { provide: getRepositoryToken(HyperVMigrationPlanEntity), useValue: mockRepo },
        { provide: getQueueToken('hyperv-migration'), useValue: mockQueue },
      ],
    }).compile();

    service = module.get<HyperVMigrationService>(HyperVMigrationService);
    (service as any).validationClient = { post: jest.fn().mockResolvedValue({ status: 'passed' }) } as unknown as InternalServiceClient;
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('rejects unknown inventory references before saving when the internal client is configured', async () => {
    const client = { get: jest.fn().mockRejectedValue(new Error('not found')) } as unknown as InternalServiceClient;
    const guarded = new HyperVMigrationService(mockRepo as never, mockQueue as never, undefined, undefined, client);
    await expect(guarded.createPlan(BASE_DTO)).rejects.toThrow('unknown or unavailable Hyper-V host or VM');
    expect(mockRepo.create).not.toHaveBeenCalled();
  });

  it('rejects a plan that uses the same host for source and target', async () => {
    const client = { get: jest.fn() } as unknown as InternalServiceClient;
    const guarded = new HyperVMigrationService(mockRepo as never, mockQueue as never, undefined, undefined, client);
    await expect(guarded.createPlan({ ...BASE_DTO, targetHostId: BASE_DTO.sourceHostId })).rejects.toThrow('source and target');
    expect((client.get as jest.Mock)).not.toHaveBeenCalled();
    expect(mockRepo.create).not.toHaveBeenCalled();
  });

  it('rejects VM snapshots that belong to a different source host', async () => {
    const sourceHost = { host: { id: 'host-src', storagePools: [] }, switches: [] };
    const targetHost = { host: { id: 'host-tgt', storagePools: [] }, switches: [] };
    const client = { get: jest.fn()
      .mockResolvedValueOnce(sourceHost)
      .mockResolvedValueOnce(targetHost)
      .mockResolvedValueOnce({ host: { id: 'host-other' }, vm: { id: 'vm-1', hostId: 'host-other' } })
      .mockResolvedValueOnce({ host: { id: 'host-src' }, vm: { id: 'vm-2', hostId: 'host-src' } }) } as unknown as InternalServiceClient;
    const guarded = new HyperVMigrationService(mockRepo as never, mockQueue as never, undefined, undefined, client);
    await expect(guarded.createPlan(BASE_DTO)).rejects.toThrow('Every selected VM');
    expect(mockRepo.create).not.toHaveBeenCalled();
  });

  it('persists sanitized inventory evidence when references validate', async () => {
    const sourceHost = { capturedAt: '2026-12-01T00:00:00.000Z', host: { id: 'host-src', storagePools: [] }, switches: [] };
    const targetHost = { capturedAt: '2026-12-01T00:00:01.000Z', host: { id: 'host-tgt', storagePools: [] }, switches: [] };
    const vm1 = { capturedAt: '2026-12-01T00:00:02.000Z', host: { id: 'host-src' }, vm: { id: 'vm-1', hostId: 'host-src', presence: 'present' } };
    const vm2 = { capturedAt: '2026-12-01T00:00:03.000Z', host: { id: 'host-src' }, vm: { id: 'vm-2', hostId: 'host-src', presence: 'present' } };
    const client = { get: jest.fn()
      .mockResolvedValueOnce(sourceHost).mockResolvedValueOnce(targetHost)
      .mockResolvedValueOnce(vm1).mockResolvedValueOnce(vm2) } as unknown as InternalServiceClient;
    const guarded = new HyperVMigrationService(mockRepo as never, mockQueue as never, undefined, undefined, client);
    const saved = makePlan();
    mockRepo.create.mockImplementation((value: unknown) => value);
    mockRepo.save.mockResolvedValue(saved);

    await guarded.createPlan(BASE_DTO);

    expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      inventorySnapshot: expect.objectContaining({ sourceHost, targetHost, vms: [vm1, vm2] }),
    }));
  });

  // -------------------------------------------------------------------------
  // createPlan()
  // -------------------------------------------------------------------------

  describe('createPlan()', () => {
    it('creates and saves a plan with status=pending', async () => {
      const saved = makePlan({ status: 'pending' as any });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      const result = await service.createPlan(BASE_DTO);

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending' }),
      );
      expect(mockRepo.save).toHaveBeenCalledWith(saved);
      expect(result).toBe(saved);
    });

    it('converts scheduledStart string to a Date when provided', async () => {
      const dto: CreateHyperVPlanDto = {
        ...BASE_DTO,
        scheduledStart: '2025-06-30T12:00:00Z',
      };
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['scheduledStart']).toBeInstanceOf(Date);
      expect((createArg['scheduledStart'] as Date).toISOString()).toBe('2025-06-30T12:00:00.000Z');
    });

    it('leaves scheduledStart undefined when not provided', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO }; // no scheduledStart
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['scheduledStart']).toBeUndefined();
    });

    it('defaults estimatedDurationMinutes to 0 when absent', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO } as any;
      delete (dto as any).estimatedDurationMinutes;
      const created = makePlan({ estimatedDurationMinutes: 0 });
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['estimatedDurationMinutes']).toBe(0);
    });

    it('uses provided storageMapping when supplied', async () => {
      const storageMapping = [{ sourceVolume: '/vol1', targetVolume: '/vol2' }] as any;
      const dto: CreateHyperVPlanDto = { ...BASE_DTO, storageMapping };
      const created = makePlan({ storageMapping });
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['storageMapping']).toBe(storageMapping);
    });

    it('defaults storageMapping to [] when not supplied', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO };
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['storageMapping']).toEqual([]);
    });

    it('defaults networkMapping to [] when not supplied', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO };
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['networkMapping']).toEqual([]);
    });

    it('always initialises rollbackPlan to []', async () => {
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(BASE_DTO);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      expect(createArg['rollbackPlan']).toEqual([]);
    });

    // ----- buildDefaultValidationChecks branches -----

    it('includes live-migration specific checks for method=live-migration', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO, method: 'live-migration' as any };
      const created = makePlan();
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      const checks = createArg['validationChecks'] as string[];
      expect(checks).toContain('Live Migration feature is enabled');
      expect(checks).toContain('Network bandwidth ≥ 1 Gbps');
      expect(checks).toContain('Hyper-V replica not active');
      // also includes common checks
      expect(checks).toContain('Target host has sufficient RAM');
    });

    it('includes shared-nothing-live specific checks for method=shared-nothing-live', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO, method: 'shared-nothing-live' as any };
      const created = makePlan({ method: 'shared-nothing-live' as any });
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      const checks = createArg['validationChecks'] as string[];
      expect(checks).toContain('SMB Direct or Ethernet available');
      expect(checks).toContain('Storage migration path accessible');
      // also includes common checks
      expect(checks).toContain('Target host has sufficient disk space');
      // does NOT include live-migration specific ones
      expect(checks).not.toContain('Live Migration feature is enabled');
    });

    it('returns only common checks for an unrecognised method', async () => {
      const dto: CreateHyperVPlanDto = { ...BASE_DTO, method: 'offline' as any };
      const created = makePlan({ method: 'offline' as any });
      mockRepo.create.mockReturnValue(created);
      mockRepo.save.mockResolvedValue(created);

      await service.createPlan(dto);

      const createArg = mockRepo.create.mock.calls[0][0] as Record<string, unknown>;
      const checks = createArg['validationChecks'] as string[];
      // common checks present
      expect(checks).toContain('Source VM is powered off or in correct state');
      expect(checks).toContain('Target host has sufficient RAM');
      expect(checks).toContain('Target host has sufficient disk space');
      expect(checks).toContain('Network switch mapping is validated');
      expect(checks).toContain('Storage path is accessible on target');
      // method-specific checks absent
      expect(checks).not.toContain('Live Migration feature is enabled');
      expect(checks).not.toContain('SMB Direct or Ethernet available');
      expect(checks).toHaveLength(5);
    });
  });

  // -------------------------------------------------------------------------
  // executePlan()
  // -------------------------------------------------------------------------

  describe('executePlan()', () => {
    it('sets status to in-progress, queues the job, and returns jobId as string', async () => {
      const plan = makePlan({ status: 'pending' as any });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockQueue.add.mockResolvedValue({ id: 'job-42' });

      const result = await service.executePlan('plan-1');

      // status mutated before save
      expect((plan as any).status).toBe('in-progress');
      expect(mockRepo.save).toHaveBeenCalledWith(plan);

      // queue call — retries with exponential backoff (see executePlan)
      expect(mockQueue.add).toHaveBeenCalledWith(
        'execute-plan',
        expect.objectContaining({ planId: 'plan-1', executionId: expect.any(String) }),
        { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } },
      );

      // return value
      expect(result).toEqual({ jobId: 'job-42' });
      expect(typeof result.jobId).toBe('string');
    });

    it('coerces numeric jobId to string', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(plan);
      mockQueue.add.mockResolvedValue({ id: 99 }); // numeric id from Bull

      const result = await service.executePlan('plan-1');
      expect(result.jobId).toBe('99');
    });

    it('carries tenant ownership into the queued execution', async () => {
      const plan = makePlan({ status: 'pending' as any, tenantId: 'tenant-a' });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));
      mockQueue.add.mockResolvedValue({ id: 'job-tenant' });

      await service.executePlan('plan-1', 'tenant-a');

      expect(mockQueue.add).toHaveBeenCalledWith(
        'execute-plan',
        expect.objectContaining({ planId: 'plan-1', tenantId: 'tenant-a' }),
        expect.any(Object),
      );
    });

    it('throws NotFoundException when plan does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.executePlan('no-such-plan')).rejects.toThrow(NotFoundException);
    });

    it('does not call queue.add when findOne throws', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await service.executePlan('bad-id').catch(() => {/* expected */});
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('throws ConflictException and does not enqueue another job when the plan is already in-progress', async () => {
      const plan = makePlan({ status: 'in-progress' as any });
      mockRepo.findOne.mockResolvedValue(plan);

      await expect(service.executePlan('plan-1')).rejects.toThrow(ConflictException);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('rejects execution when a configured approval is missing or stale', async () => {
      const plan = makePlan({ status: 'pending' as any });
      mockRepo.findOne.mockResolvedValue(plan);
      const approvalRepo = { findOne: jest.fn().mockResolvedValue(null) };
      (service as unknown as { approvalRepo: typeof approvalRepo }).approvalRepo = approvalRepo;
      await expect(service.executePlan('plan-1')).rejects.toThrow(/current administrator approval/);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('executes with a current approval hash', async () => {
      const plan = makePlan({ status: 'pending' as any });
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(plan);
      const planHash = hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceHostId: plan.sourceHostId, targetHostId: plan.targetHostId, vmIds: plan.vmIds, method: plan.method, transferPath: plan.transferPath, inventorySnapshotFingerprint: (plan.inventorySnapshot as { fingerprint?: string }).fingerprint ?? null, storageMapping: plan.storageMapping, networkMapping: plan.networkMapping });
      const approvalRepo = { findOne: jest.fn().mockResolvedValue({ planId: plan.id, planHash, approvedAt: new Date() }) };
      (service as unknown as { approvalRepo: typeof approvalRepo }).approvalRepo = approvalRepo;
      await service.executePlan('plan-1');
      expect(mockQueue.add).toHaveBeenCalled();
    });

    it('does not enqueue when configured inventory preflight is not eligible', async () => {
      const plan = makePlan({ status: 'pending' as any });
      mockRepo.findOne.mockResolvedValue(plan);
      const inventoryClient = { get: jest.fn().mockRejectedValue(new Error('inventory unavailable')) };
      (service as unknown as { inventoryClient: typeof inventoryClient }).inventoryClient = inventoryClient;

      await expect(service.executePlan('plan-1')).rejects.toThrow(/blocked by Hyper-V preflight/);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('fails closed when the plan has no inventory snapshot', async () => {
      const plan = makePlan({ inventorySnapshot: null });
      mockRepo.findOne.mockResolvedValue(plan);
      await expect(service.executePlan('plan-1')).rejects.toThrow(/complete, valid and fresh inventory snapshot/);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('rejects execution when current host evidence differs from the approved snapshot', async () => {
      const plan = makePlan({ status: 'pending' as any });
      mockRepo.findOne.mockResolvedValue(plan);
      const approvalRepo = { findOne: jest.fn().mockResolvedValue({
        planId: plan.id,
        planHash: hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceHostId: plan.sourceHostId, targetHostId: plan.targetHostId, vmIds: plan.vmIds, method: plan.method, transferPath: plan.transferPath, inventorySnapshotFingerprint: (plan.inventorySnapshot as { fingerprint?: string }).fingerprint ?? null, storageMapping: plan.storageMapping, networkMapping: plan.networkMapping }),
        approvedAt: new Date(),
      }) };
      const inventoryClient = { get: jest.fn()
        .mockResolvedValueOnce({ host: { id: 'host-src', freeRamGb: 32, storagePools: [] }, switches: [] })
        .mockResolvedValueOnce({ host: { id: 'host-tgt', freeRamGb: 1, storagePools: [] }, switches: [] })
        .mockResolvedValueOnce({ host: { id: 'host-src' }, vm: { id: 'vm-1', hostId: 'host-src', presence: 'present', disks: [], nics: [] } })
        .mockResolvedValueOnce({ host: { id: 'host-src' }, vm: { id: 'vm-2', hostId: 'host-src', presence: 'present', disks: [], nics: [] } }) };
      (service as unknown as { approvalRepo: typeof approvalRepo; inventoryClient: typeof inventoryClient }).approvalRepo = approvalRepo;
      (service as unknown as { inventoryClient: typeof inventoryClient }).inventoryClient = inventoryClient as never;

      await expect(service.executePlan('plan-1')).rejects.toThrow(/blocked by Hyper-V preflight/);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('invalidates approval when the stored host capability snapshot changes', async () => {
      const plan = makePlan({ status: 'pending' as any });
      const originalSnapshot = plan.inventorySnapshot!;
      plan.inventorySnapshot = createHyperVInventorySnapshot({
        sourceHost: { host: { id: 'host-src' }, switches: [] },
        targetHost: { host: { id: 'host-tgt', freeRamGb: 1 }, switches: [] },
        vms: [],
      });
      mockRepo.findOne.mockResolvedValue(plan);
      const originalHash = hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceHostId: plan.sourceHostId, targetHostId: plan.targetHostId, vmIds: plan.vmIds, method: plan.method, transferPath: plan.transferPath, inventorySnapshotFingerprint: originalSnapshot.fingerprint, storageMapping: plan.storageMapping, networkMapping: plan.networkMapping });
      const approvalRepo = { findOne: jest.fn().mockResolvedValue({ planId: plan.id, planHash: originalHash, approvedAt: new Date() }) };
      (service as unknown as { approvalRepo: typeof approvalRepo }).approvalRepo = approvalRepo;

      await expect(service.executePlan('plan-1')).rejects.toThrow(/current administrator approval/);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('does not mutate the approved snapshot across repeated preflight reads', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);
      const inventoryClient = { get: jest.fn()
        .mockResolvedValue({ host: { id: 'host-src' }, vm: { id: 'vm-1', hostId: 'host-src', presence: 'present', disks: [], nics: [] } }) };
      (service as unknown as { inventoryClient: typeof inventoryClient }).inventoryClient = inventoryClient as never;
      const before = JSON.stringify(plan.inventorySnapshot);
      await service.preflightPlan('plan-1');
      await service.preflightPlan('plan-1');
      expect(JSON.stringify(plan.inventorySnapshot)).toBe(before);
    });
  });

  // -------------------------------------------------------------------------
  // pausePlan()
  // -------------------------------------------------------------------------

  describe('pausePlan()', () => {
    it('sets status to paused, saves, and returns the updated plan', async () => {
      const plan = makePlan({ status: 'in-progress' as any });
      const updatedPlan = { ...plan, status: 'paused' as any };
      mockRepo.findOne.mockResolvedValue(plan);
      mockRepo.save.mockResolvedValue(updatedPlan);

      const result = await service.pausePlan('plan-1');

      expect((plan as any).status).toBe('paused');
      expect(mockRepo.save).toHaveBeenCalledWith(plan);
      expect(result).toBe(updatedPlan);
    });

    it('throws NotFoundException when plan does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.pausePlan('no-such-plan')).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // rollbackPlan()
  // -------------------------------------------------------------------------

  describe('rollbackPlan()', () => {
    it('fails closed without claiming rollback succeeded', async () => {
      const plan = makePlan({ status: 'in-progress' as any });
      mockRepo.findOne.mockResolvedValue(plan);

      await expect(service.rollbackPlan('plan-1')).rejects.toThrow(
        'Rollback execution is not implemented for Hyper-V plan plan-1; no VM or plan state was changed',
      );

      expect((plan as any).status).toBe('in-progress');
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when plan does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.rollbackPlan('no-such-plan')).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // findAll()
  // -------------------------------------------------------------------------

  describe('findAll()', () => {
    it('delegates to repo.find with correct where + order, and returns the result', async () => {
      const plans = [makePlan({ id: 'p1' }), makePlan({ id: 'p2' })];
      mockRepo.find.mockResolvedValue(plans);

      const result = await service.findAll('proj-1');

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toBe(plans);
    });

    it('returns an empty array when no plans exist for the project', async () => {
      mockRepo.find.mockResolvedValue([]);
      const result = await service.findAll('empty-project');
      expect(result).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // findOne()
  // -------------------------------------------------------------------------

  describe('findOne()', () => {
    it('returns the matching plan when found', async () => {
      const plan = makePlan();
      mockRepo.findOne.mockResolvedValue(plan);

      const result = await service.findOne('plan-1');

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1' } });
      expect(result).toBe(plan);
    });

    it('throws NotFoundException with the plan id in the message when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('missing-id')).rejects.toThrow(
        new NotFoundException('Hyper-V migration plan missing-id not found'),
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
        new NotFoundException('Hyper-V migration plan plan-1 not found'),
      );
    });

    it('returns persisted steps and events without exposing queue payloads', async () => {
      const plan = makePlan({ status: 'in-progress' as any, engineState: 'executing' as any, executionId: 'exec-1' });
      const eventRepo = { find: jest.fn().mockResolvedValue([{ id: 'event-1', fromState: 'pending', toState: 'in-progress', eventType: 'execution-requested', createdAt: new Date('2026-12-18T00:00:00Z') }]) };
      const stepRepo = { find: jest.fn().mockResolvedValue([{ id: 'step-1', ordinal: 1, kind: 'execute-plan', status: 'running', attempt: 1, checkpoint: { vmId: 'vm-1' }, evidence: { executionId: 'exec-1' }, error: null }]) };
      mockRepo.findOne.mockResolvedValue(plan);
      const detailed = new HyperVMigrationService(mockRepo as never, mockQueue as never, eventRepo as never, undefined, undefined, undefined, undefined, undefined, stepRepo as never);

      await expect(detailed.getStatus('plan-1', 'tenant-a')).resolves.toMatchObject({
        id: 'plan-1', status: 'in-progress', engineState: 'executing', executionId: 'exec-1',
        steps: [{ id: 'step-1', status: 'running', checkpointAvailable: true, evidenceAvailable: true }],
        events: [{ id: 'event-1', eventType: 'execution-requested' }],
      });
      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 'plan-1', tenantId: 'tenant-a' } });
    });
  });
});
