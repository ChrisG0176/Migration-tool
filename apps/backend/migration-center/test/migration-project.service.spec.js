"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — migration-center service — unit tests
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const common_1 = require("@nestjs/common");
const migration_project_service_1 = require("../src/migration-project/migration-project.service");
const migration_project_entity_1 = require("../src/migration-project/entities/migration-project.entity");
const migration_phase_entity_1 = require("../src/migration-project/entities/migration-phase.entity");
const migration_task_entity_1 = require("../src/migration-project/entities/migration-task.entity");
const migration_checkpoint_entity_1 = require("../src/migration-project/entities/migration-checkpoint.entity");
const migration_rollback_entity_1 = require("../src/migration-project/entities/migration-rollback.entity");
const activity_log_entity_1 = require("../src/migration-project/entities/activity-log.entity");
// ---------------------------------------------------------------------------
// Shared repo factory
// ---------------------------------------------------------------------------
function makeRepo(overrides = {}) {
    return {
        create: jest.fn((v) => v),
        save: jest.fn((v) => Promise.resolve(v)),
        find: jest.fn(() => Promise.resolve([])),
        findOne: jest.fn(() => Promise.resolve(null)),
        findOneOrFail: jest.fn(() => Promise.resolve(null)),
        count: jest.fn(() => Promise.resolve(0)),
        ...overrides,
    };
}
// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const SAVED_PROJECT = {
    id: 'proj-uuid-1',
    projectId: 'PRJ-001',
    name: 'Test Migration',
    status: 'draft',
    currentPhase: 'discovery',
    riskScore: 4.5,
    estimatedDowntimeMinutes: 120,
};
const BASE_DTO = {
    projectId: 'PRJ-001',
    name: 'Test Migration',
    scenario: 'onprem-to-cloud',
    subScenario: 'physical-to-azure',
    categories: [],
    sourceEnvironment: { type: 'hyperv' },
    targetEnvironment: { type: 'azure' },
};
// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe('MigrationProjectService', () => {
    let service;
    let projectRepo;
    let phaseRepo;
    let taskRepo;
    let checkpointRepo;
    let rollbackRepo;
    let activityRepo;
    beforeEach(async () => {
        projectRepo = makeRepo();
        phaseRepo = makeRepo();
        taskRepo = makeRepo();
        checkpointRepo = makeRepo();
        rollbackRepo = makeRepo();
        activityRepo = makeRepo();
        const module = await testing_1.Test.createTestingModule({
            providers: [
                migration_project_service_1.MigrationProjectService,
                { provide: (0, typeorm_1.getRepositoryToken)(migration_project_entity_1.MigrationProjectEntity), useValue: projectRepo },
                { provide: (0, typeorm_1.getRepositoryToken)(migration_phase_entity_1.MigrationPhaseEntity), useValue: phaseRepo },
                { provide: (0, typeorm_1.getRepositoryToken)(migration_task_entity_1.MigrationTaskEntity), useValue: taskRepo },
                { provide: (0, typeorm_1.getRepositoryToken)(migration_checkpoint_entity_1.MigrationCheckpointEntity), useValue: checkpointRepo },
                { provide: (0, typeorm_1.getRepositoryToken)(migration_rollback_entity_1.MigrationRollbackEntity), useValue: rollbackRepo },
                { provide: (0, typeorm_1.getRepositoryToken)(activity_log_entity_1.ActivityLogEntity), useValue: activityRepo },
            ],
        }).compile();
        service = module.get(migration_project_service_1.MigrationProjectService);
        jest.clearAllMocks();
    });
    // -------------------------------------------------------------------------
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    // =========================================================================
    // create()
    // =========================================================================
    describe('create', () => {
        beforeEach(() => {
            projectRepo.create.mockReturnValue(SAVED_PROJECT);
            projectRepo.save.mockResolvedValue(SAVED_PROJECT);
            // phaseRepo.create returns the arg unchanged (default factory behaviour)
            phaseRepo.save.mockResolvedValue([]);
        });
        it('saves the project entity once', async () => {
            await service.create(BASE_DTO);
            expect(projectRepo.save).toHaveBeenCalledTimes(1);
        });
        it('auto-generates all 11 workflow phases and saves them in a single call', async () => {
            await service.create(BASE_DTO);
            // phaseRepo.save is called ONCE with the full array of 11 phase objects
            expect(phaseRepo.save).toHaveBeenCalledTimes(1);
            const [phaseArray] = phaseRepo.save.mock.calls[0];
            expect(Array.isArray(phaseArray)).toBe(true);
            expect(phaseArray).toHaveLength(11);
        });
        it('each generated phase carries the saved project id and starts as pending', async () => {
            await service.create(BASE_DTO);
            const [phaseArray] = phaseRepo.save.mock.calls[0];
            for (const phase of phaseArray) {
                expect(phase.migrationProjectId).toBe(SAVED_PROJECT.id);
                expect(phase.status).toBe('pending');
            }
        });
        it('logs activity with details containing the project name', async () => {
            await service.create(BASE_DTO);
            expect(activityRepo.save).toHaveBeenCalledTimes(1);
            expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({
                action: 'PROJECT_CREATED',
                details: expect.stringContaining(SAVED_PROJECT.name),
            }));
        });
        it('returns the saved project', async () => {
            const result = await service.create(BASE_DTO);
            expect(result).toBe(SAVED_PROJECT);
        });
    });
    // =========================================================================
    // findAll()
    // =========================================================================
    describe('findAll', () => {
        it('returns all projects when no projectId filter supplied', async () => {
            const projects = [SAVED_PROJECT];
            projectRepo.find.mockResolvedValue(projects);
            const result = await service.findAll();
            expect(result).toBe(projects);
            expect(projectRepo.find).toHaveBeenCalledWith({ where: {}, order: { createdAt: 'DESC' } });
        });
        it('filters by projectId when supplied', async () => {
            projectRepo.find.mockResolvedValue([]);
            await service.findAll('PRJ-001');
            expect(projectRepo.find).toHaveBeenCalledWith({
                where: { projectId: 'PRJ-001' },
                order: { createdAt: 'DESC' },
            });
        });
    });
    // =========================================================================
    // findOne()
    // =========================================================================
    describe('findOne', () => {
        it('returns the project when found', async () => {
            projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);
            const result = await service.findOne('proj-uuid-1');
            expect(result).toBe(SAVED_PROJECT);
            expect(projectRepo.findOne).toHaveBeenCalledWith({ where: { id: 'proj-uuid-1' } });
        });
        it('throws NotFoundException when project does not exist', async () => {
            projectRepo.findOne.mockResolvedValue(null);
            await expect(service.findOne('nonexistent-id')).rejects.toThrow(common_1.NotFoundException);
        });
        it('NotFoundException message contains the requested id', async () => {
            projectRepo.findOne.mockResolvedValue(null);
            await expect(service.findOne('missing-uuid')).rejects.toThrow('missing-uuid');
        });
    });
    // =========================================================================
    // updateStatus()
    // =========================================================================
    describe('updateStatus', () => {
        it('updates the project status and saves', async () => {
            const mutableProject = { ...SAVED_PROJECT };
            projectRepo.findOne.mockResolvedValue(mutableProject);
            projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'executing' });
            const result = await service.updateStatus('proj-uuid-1', { status: 'executing' });
            expect(result.status).toBe('executing');
            expect(projectRepo.save).toHaveBeenCalledTimes(1);
        });
        it('also updates currentPhase when supplied in dto', async () => {
            const mutableProject = { ...SAVED_PROJECT };
            projectRepo.findOne.mockResolvedValue(mutableProject);
            projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'executing', currentPhase: 'inventory' });
            const result = await service.updateStatus('proj-uuid-1', {
                status: 'executing',
                currentPhase: 'inventory',
            });
            expect(result.currentPhase).toBe('inventory');
        });
        it('logs a STATUS_UPDATED activity entry', async () => {
            const mutableProject = { ...SAVED_PROJECT };
            projectRepo.findOne.mockResolvedValue(mutableProject);
            projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'completed' });
            await service.updateStatus('proj-uuid-1', { status: 'completed' });
            expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'STATUS_UPDATED' }));
        });
        it('throws NotFoundException when project id does not exist', async () => {
            projectRepo.findOne.mockResolvedValue(null);
            await expect(service.updateStatus('bad-id', { status: 'executing' })).rejects.toThrow(common_1.NotFoundException);
        });
    });
    // =========================================================================
    // getPhases()
    // =========================================================================
    describe('getPhases', () => {
        it('returns phases for the given project id in ascending createdAt order', async () => {
            const phases = [{ id: 'ph-1', phase: 'discovery' }, { id: 'ph-2', phase: 'inventory' }];
            phaseRepo.find.mockResolvedValue(phases);
            const result = await service.getPhases('proj-uuid-1');
            expect(result).toBe(phases);
            expect(phaseRepo.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-uuid-1' },
                order: { createdAt: 'ASC' },
            });
        });
        it('returns an empty array when no phases exist', async () => {
            phaseRepo.find.mockResolvedValue([]);
            const result = await service.getPhases('proj-uuid-1');
            expect(result).toEqual([]);
        });
    });
    // =========================================================================
    // createTask() and getTasks()
    // =========================================================================
    describe('createTask', () => {
        it('creates and returns a task with pending status and retryCount 0', async () => {
            const taskData = { title: 'Install agent', phaseId: 'ph-1' };
            const expectedTask = {
                ...taskData,
                migrationProjectId: 'proj-uuid-1',
                status: 'pending',
                retryCount: 0,
                metadata: {},
            };
            taskRepo.create.mockReturnValue(expectedTask);
            taskRepo.save.mockResolvedValue(expectedTask);
            const result = await service.createTask('proj-uuid-1', taskData);
            expect(result).toBe(expectedTask);
            expect(taskRepo.create).toHaveBeenCalledWith(expect.objectContaining({
                migrationProjectId: 'proj-uuid-1',
                status: 'pending',
                retryCount: 0,
            }));
        });
    });
    describe('getTasks', () => {
        it('returns tasks for the given project, unfiltered when no phaseId', async () => {
            const tasks = [{ id: 'task-1', title: 'Do something' }];
            taskRepo.find.mockResolvedValue(tasks);
            const result = await service.getTasks('proj-uuid-1');
            expect(result).toBe(tasks);
            expect(taskRepo.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-uuid-1' },
                order: { priority: 'DESC', createdAt: 'ASC' },
            });
        });
        it('includes phaseId in the where clause when supplied', async () => {
            taskRepo.find.mockResolvedValue([]);
            await service.getTasks('proj-uuid-1', 'ph-1');
            expect(taskRepo.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-uuid-1', phaseId: 'ph-1' },
                order: { priority: 'DESC', createdAt: 'ASC' },
            });
        });
    });
    // =========================================================================
    // updateTask()
    // =========================================================================
    describe('updateTask', () => {
        it('sets startedAt when status transitions to in-progress', async () => {
            const existingTask = { id: 'task-1', status: 'pending', retryCount: 0, startedAt: undefined };
            taskRepo.findOneOrFail.mockResolvedValue(existingTask);
            taskRepo.save.mockImplementation((t) => Promise.resolve(t));
            const result = await service.updateTask('task-1', { status: 'in-progress' });
            expect(result.startedAt).toBeDefined();
        });
        it('sets completedAt when status transitions to completed', async () => {
            const existingTask = { id: 'task-1', status: 'in-progress', retryCount: 0, startedAt: new Date() };
            taskRepo.findOneOrFail.mockResolvedValue(existingTask);
            taskRepo.save.mockImplementation((t) => Promise.resolve(t));
            const result = await service.updateTask('task-1', { status: 'completed' });
            expect(result.completedAt).toBeDefined();
        });
        it('increments retryCount when status is retrying', async () => {
            const existingTask = { id: 'task-1', status: 'in-progress', retryCount: 2, startedAt: new Date() };
            taskRepo.findOneOrFail.mockResolvedValue(existingTask);
            taskRepo.save.mockImplementation((t) => Promise.resolve(t));
            const result = await service.updateTask('task-1', { status: 'retrying' });
            expect(result.retryCount).toBe(3);
        });
    });
    // =========================================================================
    // createCheckpoint() and getCheckpoints()
    // =========================================================================
    describe('createCheckpoint', () => {
        it('saves checkpoint and logs activity', async () => {
            projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);
            const checkpointDto = {
                phase: 'validation',
                label: 'Pre-cutover state',
                stateSnapshot: { vms: 5 },
                createdBy: 'eng-1',
            };
            const savedCheckpoint = { id: 'cp-1', ...checkpointDto, migrationProjectId: 'proj-uuid-1' };
            checkpointRepo.create.mockReturnValue(savedCheckpoint);
            checkpointRepo.save.mockResolvedValue(savedCheckpoint);
            const result = await service.createCheckpoint('proj-uuid-1', checkpointDto);
            expect(result).toBe(savedCheckpoint);
            expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'CHECKPOINT_CREATED' }));
        });
        it('throws NotFoundException when project does not exist', async () => {
            projectRepo.findOne.mockResolvedValue(null);
            await expect(service.createCheckpoint('bad-id', {
                phase: 'validation',
                label: 'x',
                createdBy: 'eng-1',
            })).rejects.toThrow(common_1.NotFoundException);
        });
    });
    describe('getCheckpoints', () => {
        it('returns checkpoints sorted by createdAt DESC', async () => {
            const checkpoints = [{ id: 'cp-2' }, { id: 'cp-1' }];
            checkpointRepo.find.mockResolvedValue(checkpoints);
            const result = await service.getCheckpoints('proj-uuid-1');
            expect(result).toBe(checkpoints);
            expect(checkpointRepo.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-uuid-1' },
                order: { createdAt: 'DESC' },
            });
        });
    });
    // =========================================================================
    // triggerRollback() and getRollbacks()
    // =========================================================================
    describe('triggerRollback', () => {
        it('creates a rollback record, sets project status to rolled-back, and logs activity', async () => {
            const mutableProject = { ...SAVED_PROJECT };
            projectRepo.findOne.mockResolvedValue(mutableProject);
            projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'rolled-back' });
            const rollbackDto = { triggeredBy: 'eng-1', reason: 'Disk saturation', steps: [] };
            const savedRollback = { id: 'rb-1', ...rollbackDto, migrationProjectId: 'proj-uuid-1', status: 'pending' };
            rollbackRepo.create.mockReturnValue(savedRollback);
            rollbackRepo.save.mockResolvedValue(savedRollback);
            const result = await service.triggerRollback('proj-uuid-1', rollbackDto);
            expect(result).toBe(savedRollback);
            expect(projectRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'rolled-back' }));
            expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'ROLLBACK_TRIGGERED' }));
        });
        it('throws NotFoundException when project does not exist', async () => {
            projectRepo.findOne.mockResolvedValue(null);
            await expect(service.triggerRollback('bad-id', { triggeredBy: 'eng-1', reason: 'test' })).rejects.toThrow(common_1.NotFoundException);
        });
    });
    describe('getRollbacks', () => {
        it('returns rollbacks for the given project sorted by createdAt DESC', async () => {
            const rollbacks = [{ id: 'rb-1' }, { id: 'rb-2' }];
            rollbackRepo.find.mockResolvedValue(rollbacks);
            const result = await service.getRollbacks('proj-uuid-1');
            expect(result).toBe(rollbacks);
            expect(rollbackRepo.find).toHaveBeenCalledWith({
                where: { migrationProjectId: 'proj-uuid-1' },
                order: { createdAt: 'DESC' },
            });
        });
    });
    // =========================================================================
    // advancePhase()
    // =========================================================================
    describe('advancePhase', () => {
        it('transitions a pending phase to in-progress and sets startedAt', async () => {
            const phaseEntity = { id: 'ph-1', migrationProjectId: 'proj-uuid-1', phase: 'discovery', status: 'pending', startedAt: undefined };
            phaseRepo.findOne.mockResolvedValue(phaseEntity);
            phaseRepo.save.mockImplementation((e) => Promise.resolve(e));
            const result = await service.advancePhase('proj-uuid-1', 'discovery', 'eng-1');
            expect(result.status).toBe('in-progress');
            expect(result.startedAt).toBeDefined();
        });
        it('transitions an in-progress phase to completed and logs activity', async () => {
            const phaseEntity = {
                id: 'ph-1', migrationProjectId: 'proj-uuid-1', phase: 'discovery',
                status: 'in-progress', startedAt: new Date(), completedAt: undefined, completionPercent: 50,
            };
            phaseRepo.findOne.mockResolvedValue(phaseEntity);
            phaseRepo.save.mockImplementation((e) => Promise.resolve(e));
            projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);
            const result = await service.advancePhase('proj-uuid-1', 'discovery', 'eng-1');
            expect(result.status).toBe('completed');
            expect(result.completionPercent).toBe(100);
            expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'PHASE_COMPLETED' }));
        });
        it('throws NotFoundException when phase does not exist', async () => {
            phaseRepo.findOne.mockResolvedValue(null);
            await expect(service.advancePhase('proj-uuid-1', 'discovery', 'eng-1')).rejects.toThrow(common_1.NotFoundException);
        });
    });
    // =========================================================================
    // getDashboardSummary()
    // =========================================================================
    describe('getDashboardSummary', () => {
        it('counts active, completed and failed projects correctly', async () => {
            const projects = [
                { ...SAVED_PROJECT, status: 'executing', riskScore: 2, estimatedDowntimeMinutes: 60 },
                { ...SAVED_PROJECT, id: 'p2', status: 'completed', riskScore: 1, estimatedDowntimeMinutes: 30 },
                { ...SAVED_PROJECT, id: 'p3', status: 'failed', riskScore: 8, estimatedDowntimeMinutes: 0 },
                { ...SAVED_PROJECT, id: 'p4', status: 'monitoring', riskScore: 3, estimatedDowntimeMinutes: 20 },
            ];
            projectRepo.find.mockResolvedValue(projects);
            activityRepo.find.mockResolvedValue([]);
            const summary = await service.getDashboardSummary();
            expect(summary.activeProjects).toBe(2); // executing + monitoring
            expect(summary.completedProjects).toBe(1);
            expect(summary.failedProjects).toBe(1);
        });
        it('calculates avgRiskScore as average of all project risk scores', async () => {
            const projects = [
                { ...SAVED_PROJECT, status: 'draft', riskScore: 4, estimatedDowntimeMinutes: 0 },
                { ...SAVED_PROJECT, id: 'p2', status: 'draft', riskScore: 8, estimatedDowntimeMinutes: 0 },
            ];
            projectRepo.find.mockResolvedValue(projects);
            activityRepo.find.mockResolvedValue([]);
            const summary = await service.getDashboardSummary();
            expect(summary.avgRiskScore).toBeCloseTo(6);
        });
        it('returns avgRiskScore of 0 when there are no projects', async () => {
            projectRepo.find.mockResolvedValue([]);
            activityRepo.find.mockResolvedValue([]);
            const summary = await service.getDashboardSummary();
            expect(summary.avgRiskScore).toBe(0);
        });
        it('sums estimatedTotalDowntimeMinutes across all projects', async () => {
            const projects = [
                { ...SAVED_PROJECT, status: 'executing', riskScore: 2, estimatedDowntimeMinutes: 60 },
                { ...SAVED_PROJECT, id: 'p2', status: 'completed', riskScore: 1, estimatedDowntimeMinutes: 45 },
            ];
            projectRepo.find.mockResolvedValue(projects);
            activityRepo.find.mockResolvedValue([]);
            const summary = await service.getDashboardSummary();
            expect(summary.estimatedTotalDowntimeMinutes).toBe(105);
        });
        it('maps recent activity log entries into the summary shape', async () => {
            projectRepo.find.mockResolvedValue([]);
            const activityLog = [
                {
                    id: 'log-1',
                    migrationProjectId: 'proj-uuid-1',
                    projectName: 'Test Migration',
                    action: 'PROJECT_CREATED',
                    performedBy: 'system',
                    timestamp: new Date('2026-01-01T00:00:00Z'),
                    details: 'Created',
                },
            ];
            activityRepo.find.mockResolvedValue(activityLog);
            const summary = await service.getDashboardSummary();
            expect(summary.recentActivity).toHaveLength(1);
            expect(summary.recentActivity[0]).toMatchObject({
                id: 'log-1',
                action: 'PROJECT_CREATED',
                performedBy: 'system',
                details: 'Created',
            });
        });
        it('filters by projectId when supplied', async () => {
            projectRepo.find.mockResolvedValue([]);
            activityRepo.find.mockResolvedValue([]);
            await service.getDashboardSummary('PRJ-001');
            expect(projectRepo.find).toHaveBeenCalledWith({ where: { projectId: 'PRJ-001' } });
        });
    });
});
