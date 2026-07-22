"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — hyperv-migration service — unit tests
// Covers all public methods and every branch in HyperVMigrationService.
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const bull_1 = require("@nestjs/bull");
const common_1 = require("@nestjs/common");
const hyperv_migration_service_1 = require("../src/hyperv-migration/hyperv-migration.service");
const hyperv_migration_plan_entity_1 = require("../src/hyperv-migration/entities/hyperv-migration-plan.entity");
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makePlan(overrides = {}) {
    return {
        id: 'plan-1',
        migrationProjectId: 'proj-1',
        sourceHostId: 'host-src',
        targetHostId: 'host-tgt',
        vmIds: ['vm-1', 'vm-2'],
        method: 'live-migration',
        status: 'pending',
        validationChecks: [],
        rollbackPlan: [],
        estimatedDurationMinutes: 60,
        storageMapping: [],
        networkMapping: [],
        scheduledStart: undefined,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides,
    };
}
const BASE_DTO = {
    migrationProjectId: 'proj-1',
    sourceHostId: 'host-src',
    targetHostId: 'host-tgt',
    vmIds: ['vm-1', 'vm-2'],
    method: 'live-migration',
    estimatedDurationMinutes: 60,
};
// ---------------------------------------------------------------------------
// Mock factories — recreated before each test so clearAllMocks() keeps them clean
// ---------------------------------------------------------------------------
let mockRepo;
let mockQueue;
beforeEach(() => {
    mockRepo = {
        create: jest.fn((v) => ({ ...v })),
        save: jest.fn((v) => Promise.resolve({ id: 'plan-1', ...v })),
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
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                hyperv_migration_service_1.HyperVMigrationService,
                { provide: (0, typeorm_1.getRepositoryToken)(hyperv_migration_plan_entity_1.HyperVMigrationPlanEntity), useValue: mockRepo },
                { provide: (0, bull_1.getQueueToken)('hyperv-migration'), useValue: mockQueue },
            ],
        }).compile();
        service = module.get(hyperv_migration_service_1.HyperVMigrationService);
    });
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    // -------------------------------------------------------------------------
    // createPlan()
    // -------------------------------------------------------------------------
    describe('createPlan()', () => {
        it('creates and saves a plan with status=pending', async () => {
            const saved = makePlan({ status: 'pending' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            const result = await service.createPlan(BASE_DTO);
            expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
            expect(mockRepo.save).toHaveBeenCalledWith(saved);
            expect(result).toBe(saved);
        });
        it('converts scheduledStart string to a Date when provided', async () => {
            const dto = {
                ...BASE_DTO,
                scheduledStart: '2025-06-30T12:00:00Z',
            };
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['scheduledStart']).toBeInstanceOf(Date);
            expect(createArg['scheduledStart'].toISOString()).toBe('2025-06-30T12:00:00.000Z');
        });
        it('leaves scheduledStart undefined when not provided', async () => {
            const dto = { ...BASE_DTO }; // no scheduledStart
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['scheduledStart']).toBeUndefined();
        });
        it('defaults estimatedDurationMinutes to 0 when absent', async () => {
            const dto = { ...BASE_DTO };
            delete dto.estimatedDurationMinutes;
            const created = makePlan({ estimatedDurationMinutes: 0 });
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['estimatedDurationMinutes']).toBe(0);
        });
        it('uses provided storageMapping when supplied', async () => {
            const storageMapping = [{ sourceVolume: '/vol1', targetVolume: '/vol2' }];
            const dto = { ...BASE_DTO, storageMapping };
            const created = makePlan({ storageMapping });
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['storageMapping']).toBe(storageMapping);
        });
        it('defaults storageMapping to [] when not supplied', async () => {
            const dto = { ...BASE_DTO };
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['storageMapping']).toEqual([]);
        });
        it('defaults networkMapping to [] when not supplied', async () => {
            const dto = { ...BASE_DTO };
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['networkMapping']).toEqual([]);
        });
        it('always initialises rollbackPlan to []', async () => {
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(BASE_DTO);
            const createArg = mockRepo.create.mock.calls[0][0];
            expect(createArg['rollbackPlan']).toEqual([]);
        });
        // ----- buildDefaultValidationChecks branches -----
        it('includes live-migration specific checks for method=live-migration', async () => {
            const dto = { ...BASE_DTO, method: 'live-migration' };
            const created = makePlan();
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            const checks = createArg['validationChecks'];
            expect(checks).toContain('Live Migration feature is enabled');
            expect(checks).toContain('Network bandwidth ≥ 1 Gbps');
            expect(checks).toContain('Hyper-V replica not active');
            // also includes common checks
            expect(checks).toContain('Target host has sufficient RAM');
        });
        it('includes shared-nothing-live specific checks for method=shared-nothing-live', async () => {
            const dto = { ...BASE_DTO, method: 'shared-nothing-live' };
            const created = makePlan({ method: 'shared-nothing-live' });
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            const checks = createArg['validationChecks'];
            expect(checks).toContain('SMB Direct or Ethernet available');
            expect(checks).toContain('Storage migration path accessible');
            // also includes common checks
            expect(checks).toContain('Target host has sufficient disk space');
            // does NOT include live-migration specific ones
            expect(checks).not.toContain('Live Migration feature is enabled');
        });
        it('returns only common checks for an unrecognised method', async () => {
            const dto = { ...BASE_DTO, method: 'offline' };
            const created = makePlan({ method: 'offline' });
            mockRepo.create.mockReturnValue(created);
            mockRepo.save.mockResolvedValue(created);
            await service.createPlan(dto);
            const createArg = mockRepo.create.mock.calls[0][0];
            const checks = createArg['validationChecks'];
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
            const plan = makePlan({ status: 'pending' });
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockImplementation((v) => Promise.resolve(v));
            mockQueue.add.mockResolvedValue({ id: 'job-42' });
            const result = await service.executePlan('plan-1');
            // status mutated before save
            expect(plan.status).toBe('in-progress');
            expect(mockRepo.save).toHaveBeenCalledWith(plan);
            // queue call
            expect(mockQueue.add).toHaveBeenCalledWith('execute-plan', { planId: 'plan-1' }, { attempts: 1 });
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
        it('throws NotFoundException when plan does not exist', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await expect(service.executePlan('no-such-plan')).rejects.toThrow(common_1.NotFoundException);
        });
        it('does not call queue.add when findOne throws', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await service.executePlan('bad-id').catch(() => { });
            expect(mockQueue.add).not.toHaveBeenCalled();
        });
    });
    // -------------------------------------------------------------------------
    // pausePlan()
    // -------------------------------------------------------------------------
    describe('pausePlan()', () => {
        it('sets status to paused, saves, and returns the updated plan', async () => {
            const plan = makePlan({ status: 'in-progress' });
            const updatedPlan = { ...plan, status: 'paused' };
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockResolvedValue(updatedPlan);
            const result = await service.pausePlan('plan-1');
            expect(plan.status).toBe('paused');
            expect(mockRepo.save).toHaveBeenCalledWith(plan);
            expect(result).toBe(updatedPlan);
        });
        it('throws NotFoundException when plan does not exist', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await expect(service.pausePlan('no-such-plan')).rejects.toThrow(common_1.NotFoundException);
        });
    });
    // -------------------------------------------------------------------------
    // rollbackPlan()
    // -------------------------------------------------------------------------
    describe('rollbackPlan()', () => {
        it('sets status to rolled-back, saves, and returns the updated plan', async () => {
            const plan = makePlan({ status: 'in-progress' });
            const updatedPlan = { ...plan, status: 'rolled-back' };
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockResolvedValue(updatedPlan);
            const result = await service.rollbackPlan('plan-1');
            expect(plan.status).toBe('rolled-back');
            expect(mockRepo.save).toHaveBeenCalledWith(plan);
            expect(result).toBe(updatedPlan);
        });
        it('throws NotFoundException when plan does not exist', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await expect(service.rollbackPlan('no-such-plan')).rejects.toThrow(common_1.NotFoundException);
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
            await expect(service.findOne('missing-id')).rejects.toThrow(new common_1.NotFoundException('Hyper-V migration plan missing-id not found'));
        });
    });
});
