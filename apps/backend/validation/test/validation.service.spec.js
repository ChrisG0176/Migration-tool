"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — validation service — unit tests
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const bull_1 = require("@nestjs/bull");
const common_1 = require("@nestjs/common");
const validation_service_1 = require("../src/validation/validation.service");
const migration_validation_entity_1 = require("../src/validation/entities/migration-validation.entity");
const mockEntity = (overrides = {}) => ({
    id: 'vc-1',
    migrationProjectId: 'proj-1',
    validationType: 'connectivity',
    description: 'Source reachable',
    status: 'pending',
    result: undefined,
    actualValue: undefined,
    runAt: undefined,
    durationMs: undefined,
    ...overrides,
});
const mockRepo = {
    create: jest.fn((v) => ({ ...mockEntity(), ...v })),
    save: jest.fn((v) => Promise.resolve(v)),
    find: jest.fn(() => Promise.resolve([])),
    findOne: jest.fn(),
    update: jest.fn(),
};
const mockQueue = {
    add: jest.fn(() => Promise.resolve({ id: 'job-1' })),
};
describe('ValidationService', () => {
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                validation_service_1.ValidationService,
                { provide: (0, typeorm_1.getRepositoryToken)(migration_validation_entity_1.MigrationValidationEntity), useValue: mockRepo },
                { provide: (0, bull_1.getQueueToken)('validation-jobs'), useValue: mockQueue },
            ],
        }).compile();
        service = module.get(validation_service_1.ValidationService);
        jest.clearAllMocks();
    });
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    describe('createValidation', () => {
        it('creates a validation check with pending status', async () => {
            const data = { migrationProjectId: 'proj-1', validationType: 'resources', description: 'Disk space' };
            await service.createValidation(data);
            expect(mockRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }));
            expect(mockRepo.save).toHaveBeenCalled();
        });
    });
    describe('runValidation', () => {
        it('enqueues a job with validationId and returns jobId', async () => {
            mockRepo.findOne.mockResolvedValueOnce(mockEntity({ status: 'pending' }));
            const result = await service.runValidation('vc-1');
            expect(mockQueue.add).toHaveBeenCalledWith('run-check', { validationId: 'vc-1' }, expect.any(Object));
            expect(result).toHaveProperty('jobId', 'job-1');
        });
        it('throws NotFoundException for unknown check', async () => {
            mockRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.runValidation('unknown')).rejects.toThrow(common_1.NotFoundException);
        });
    });
    describe('getSummary', () => {
        it('returns aggregated counts from all validations', async () => {
            const checks = [
                mockEntity({ status: 'passed' }),
                mockEntity({ id: 'vc-2', status: 'passed' }),
                mockEntity({ id: 'vc-3', status: 'failed' }),
                mockEntity({ id: 'vc-4', status: 'pending' }),
                mockEntity({ id: 'vc-5', status: 'pending' }),
                mockEntity({ id: 'vc-6', status: 'running' }),
            ];
            mockRepo.find.mockResolvedValueOnce(checks);
            const summary = await service.getSummary('proj-1');
            expect(summary.total).toBe(6);
            expect(summary.passed).toBe(2);
            expect(summary.failed).toBe(1);
            expect(summary.pending).toBe(2);
            expect(summary.running).toBe(1);
        });
    });
    describe('bulkCreate', () => {
        it('creates multiple validation checks', async () => {
            const checks = [
                { validationType: 'connectivity', description: 'Ping test' },
                { validationType: 'resources', description: 'Disk check' },
            ];
            mockRepo.save.mockResolvedValueOnce(checks.map((c, i) => ({ ...mockEntity({ id: `vc-${i}` }), ...c })));
            const result = await service.bulkCreate('proj-1', checks);
            expect(mockRepo.create).toHaveBeenCalledTimes(2);
        });
    });
});
