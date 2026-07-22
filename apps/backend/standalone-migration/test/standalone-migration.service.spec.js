"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — standalone-migration service — unit tests
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const bull_1 = require("@nestjs/bull");
const common_1 = require("@nestjs/common");
const standalone_migration_service_1 = require("../src/standalone-migration/standalone-migration.service");
const standalone_migration_plan_entity_1 = require("../src/standalone-migration/entities/standalone-migration-plan.entity");
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const makePlan = (overrides = {}) => ({
    id: 'plan-1',
    migrationProjectId: 'proj-1',
    sourceServerId: 'server-src',
    targetType: 'azure',
    targetSpec: { cpu: 4, ramGb: 16, storageGb: 500, os: 'Windows Server 2022' },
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
});
// Shared mock implementations — reset between tests via jest.clearAllMocks()
const mockRepo = {
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
};
const mockQueue = {
    add: jest.fn(),
};
// Minimal DTO used as a base for most tests
const BASE_DTO = {
    migrationProjectId: 'proj-1',
    sourceServerId: 'server-src',
    targetType: 'azure',
    targetSpec: { cpu: 4, ramGb: 16, storageGb: 500, os: 'Windows Server 2022' },
};
// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe('StandaloneMigrationService', () => {
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                standalone_migration_service_1.StandaloneMigrationService,
                {
                    provide: (0, typeorm_1.getRepositoryToken)(standalone_migration_plan_entity_1.StandaloneMigrationPlanEntity),
                    useValue: mockRepo,
                },
                {
                    provide: (0, bull_1.getQueueToken)('standalone-migration'),
                    useValue: mockQueue,
                },
            ],
        }).compile();
        service = module.get(standalone_migration_service_1.StandaloneMigrationService);
        jest.clearAllMocks();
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
            expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', rollbackPlan: [] }));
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
                targetSpec: {},
            });
            const arg = mockRepo.create.mock.calls[0][0];
            expect(arg.rolesToMigrate).toEqual([]);
            expect(arg.applicationsToMigrate).toEqual([]);
            expect(arg.estimatedDurationMinutes).toBe(0);
            expect(arg.storageRequiredGb).toBe(0);
            expect(arg.networkMapping).toEqual([]);
            expect(arg.rollbackPlan).toEqual([]);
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
                networkMapping: [{ sourceVlan: 10, targetVlan: 20 }],
            });
            const arg = mockRepo.create.mock.calls[0][0];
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
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
            expect(validationChecks).toEqual(expect.arrayContaining([
                'Source server is accessible',
                'Azure subscription has sufficient quota',
                'VNet peering configured',
                'Azure Migrate assessment complete',
            ]));
            // No AWS or hypervisor extras
            expect(validationChecks).not.toContain('AWS Application Migration Service ready');
            expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
        });
        it('includes AWS-specific checks for targetType "aws"', async () => {
            const saved = makePlan({ targetType: 'aws' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            await service.createPlan({ ...BASE_DTO, targetType: 'aws' });
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
            expect(validationChecks).toEqual(expect.arrayContaining([
                'Source server is accessible',
                'AWS account has sufficient limits',
                'VPC configured',
                'AWS Application Migration Service ready',
            ]));
            expect(validationChecks).not.toContain('Azure Migrate assessment complete');
            expect(validationChecks).not.toContain('Hypervisor host has sufficient resources');
        });
        it('includes hypervisor checks for targetType "vmware"', async () => {
            const saved = makePlan({ targetType: 'vmware' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            await service.createPlan({ ...BASE_DTO, targetType: 'vmware' });
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
            expect(validationChecks).toEqual(expect.arrayContaining([
                'Source server is accessible',
                'Hypervisor host has sufficient resources',
                'Virtual network mapped',
                'Storage datastore/pool accessible',
            ]));
            expect(validationChecks).not.toContain('Azure Migrate assessment complete');
            expect(validationChecks).not.toContain('AWS Application Migration Service ready');
        });
        it('includes hypervisor checks for targetType "hyperv"', async () => {
            const saved = makePlan({ targetType: 'hyperv' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            await service.createPlan({ ...BASE_DTO, targetType: 'hyperv' });
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
            expect(validationChecks).toEqual(expect.arrayContaining([
                'Hypervisor host has sufficient resources',
                'Virtual network mapped',
                'Storage datastore/pool accessible',
            ]));
        });
        it('returns only common checks for targetType "physical"', async () => {
            const saved = makePlan({ targetType: 'physical' });
            mockRepo.create.mockReturnValue(saved);
            mockRepo.save.mockResolvedValue(saved);
            await service.createPlan({ ...BASE_DTO, targetType: 'physical' });
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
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
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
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
            const { validationChecks } = mockRepo.create.mock.calls[0][0];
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
            mockRepo.save.mockImplementation((v) => Promise.resolve(v));
            mockQueue.add.mockResolvedValue({ id: 'job-42' });
            const result = await service.executePlan('plan-1');
            // Status mutation happens before queue.add
            expect(plan.status).toBe('in-progress');
            expect(mockRepo.save).toHaveBeenCalledWith(plan);
            expect(mockQueue.add).toHaveBeenCalledWith('execute-standalone', { planId: 'plan-1' }, { attempts: 1 });
            expect(result).toEqual({ jobId: 'job-42' });
        });
        it('returns jobId coerced to string when queue returns a numeric id', async () => {
            const plan = makePlan({ status: 'pending' });
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockImplementation((v) => Promise.resolve(v));
            // Bull can return numeric ids
            mockQueue.add.mockResolvedValue({ id: 99 });
            const result = await service.executePlan('plan-1');
            expect(result).toEqual({ jobId: '99' });
        });
        it('throws NotFoundException when the plan does not exist', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await expect(service.executePlan('non-existent')).rejects.toThrow(common_1.NotFoundException);
            expect(mockQueue.add).not.toHaveBeenCalled();
        });
    });
    // -------------------------------------------------------------------------
    // updateStatus()
    // -------------------------------------------------------------------------
    describe('updateStatus()', () => {
        it('mutates plan.status and saves the updated entity', async () => {
            const plan = makePlan({ status: 'pending' });
            const updated = { ...plan, status: 'completed' };
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockResolvedValue(updated);
            const result = await service.updateStatus('plan-1', 'completed');
            expect(plan.status).toBe('completed');
            expect(mockRepo.save).toHaveBeenCalledWith(plan);
            expect(result).toBe(updated);
        });
        it('can transition a plan to "failed" status', async () => {
            const plan = makePlan({ status: 'in-progress' });
            const updated = { ...plan, status: 'failed' };
            mockRepo.findOne.mockResolvedValue(plan);
            mockRepo.save.mockResolvedValue(updated);
            const result = await service.updateStatus('plan-1', 'failed');
            expect(result.status).toBe('failed');
        });
        it('throws NotFoundException when the plan does not exist', async () => {
            mockRepo.findOne.mockResolvedValue(null);
            await expect(service.updateStatus('non-existent', 'completed')).rejects.toThrow(common_1.NotFoundException);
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
            await expect(service.findOne('missing-id')).rejects.toThrow(new common_1.NotFoundException('Standalone migration plan missing-id not found'));
        });
        it('propagates repository errors', async () => {
            const dbError = new Error('DB connection lost');
            mockRepo.findOne.mockRejectedValue(dbError);
            await expect(service.findOne('plan-1')).rejects.toThrow('DB connection lost');
        });
    });
});
