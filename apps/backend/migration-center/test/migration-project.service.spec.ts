// ProWinTech Migration Suite — migration-center service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { MigrationProjectService } from '../src/migration-project/migration-project.service';
import { MigrationProjectEntity } from '../src/migration-project/entities/migration-project.entity';
import { MigrationPhaseEntity } from '../src/migration-project/entities/migration-phase.entity';
import { MigrationTaskEntity } from '../src/migration-project/entities/migration-task.entity';
import { MigrationCheckpointEntity } from '../src/migration-project/entities/migration-checkpoint.entity';
import { MigrationRollbackEntity } from '../src/migration-project/entities/migration-rollback.entity';
import { ActivityLogEntity } from '../src/migration-project/entities/activity-log.entity';
import { HyperVVMEntity } from '../src/hyperv-inventory/entities/hyperv-vm.entity';
import { StandaloneServerEntity } from '../src/standalone-inventory/entities/standalone-server.entity';

// ---------------------------------------------------------------------------
// Shared repo factory
// ---------------------------------------------------------------------------
function makeRepo<T>(overrides: Partial<{
  create: jest.Mock;
  save: jest.Mock;
  find: jest.Mock;
  findOne: jest.Mock;
  findOneOrFail: jest.Mock;
  count: jest.Mock;
}> = {}) {
  return {
    create: jest.fn((v: unknown) => v),
    save: jest.fn((v: unknown) => Promise.resolve(v)),
    find: jest.fn(() => Promise.resolve([])) as jest.Mock,
    findOne: jest.fn(() => Promise.resolve(null)) as jest.Mock,
    findOneOrFail: jest.fn(() => Promise.resolve(null)) as jest.Mock,
    count: jest.fn(() => Promise.resolve(0)),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Transaction manager mock — create()/triggerRollback() now run inside
// `this.projectRepo.manager.transaction(async (manager) => ...)`. This
// dispatches manager.create/save(EntityClass, ...) to the same per-entity
// repo mocks the rest of the suite already asserts against, so existing
// assertions (e.g. "phaseRepo.save called once with 11 phases") continue
// to reflect what actually happened, now via the shared transaction manager.
interface MockManager {
  create: jest.Mock;
  save: jest.Mock;
  transaction: jest.Mock;
}

function makeManager(reposByEntity: Map<unknown, ReturnType<typeof makeRepo>>): MockManager {
  const manager: MockManager = {
    create: jest.fn((EntityClass: unknown, data: unknown) => {
      const repo = reposByEntity.get(EntityClass);
      return repo ? repo.create(data) : data;
    }),
    save: jest.fn((EntityClass: unknown, data: unknown) => {
      const repo = reposByEntity.get(EntityClass);
      return repo ? repo.save(data) : Promise.resolve(data);
    }),
    transaction: jest.fn(async (cb: (m: MockManager) => Promise<unknown>) => cb(manager)),
  };
  return manager;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const SAVED_PROJECT = {
  id: 'proj-uuid-1',
  projectId: 'PRJ-001',
  name: 'Test Migration',
  status: 'draft' as const,
  currentPhase: 'discovery' as const,
  riskScore: 4.5,
  estimatedDowntimeMinutes: 120,
};

const BASE_DTO = {
  projectId: 'PRJ-001',
  name: 'Test Migration',
  scenario: 'onprem-to-cloud' as const,
  subScenario: 'onprem-to-azure' as const,
  categories: [] as never[],
  sourceEnvironment: { type: 'hyperv' } as never,
  targetEnvironment: { type: 'azure' } as never,
};

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------
describe('MigrationProjectService', () => {
  let service: MigrationProjectService;
  let projectRepo: ReturnType<typeof makeRepo>;
  let phaseRepo: ReturnType<typeof makeRepo>;
  let taskRepo: ReturnType<typeof makeRepo>;
  let checkpointRepo: ReturnType<typeof makeRepo>;
  let rollbackRepo: ReturnType<typeof makeRepo>;
  let activityRepo: ReturnType<typeof makeRepo>;
  let hypervVmRepo: ReturnType<typeof makeRepo>;
  let physicalServerRepo: ReturnType<typeof makeRepo>;
  let dataSource: { query: jest.Mock };

  beforeEach(async () => {
    projectRepo = makeRepo();
    phaseRepo = makeRepo();
    taskRepo = makeRepo();
    checkpointRepo = makeRepo();
    rollbackRepo = makeRepo();
    activityRepo = makeRepo();
    hypervVmRepo = makeRepo();
    physicalServerRepo = makeRepo();
    dataSource = { query: jest.fn(() => Promise.resolve([{ count: '0' }])) };

    const manager = makeManager(new Map<unknown, ReturnType<typeof makeRepo>>([
      [MigrationProjectEntity, projectRepo],
      [MigrationPhaseEntity, phaseRepo],
      [MigrationTaskEntity, taskRepo],
      [MigrationCheckpointEntity, checkpointRepo],
      [MigrationRollbackEntity, rollbackRepo],
      [ActivityLogEntity, activityRepo],
      [HyperVVMEntity, hypervVmRepo],
      [StandaloneServerEntity, physicalServerRepo],
    ]));
    (projectRepo as unknown as { manager: unknown }).manager = manager;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MigrationProjectService,
        { provide: getRepositoryToken(MigrationProjectEntity), useValue: projectRepo },
        { provide: getRepositoryToken(MigrationPhaseEntity), useValue: phaseRepo },
        { provide: getRepositoryToken(MigrationTaskEntity), useValue: taskRepo },
        { provide: getRepositoryToken(MigrationCheckpointEntity), useValue: checkpointRepo },
        { provide: getRepositoryToken(MigrationRollbackEntity), useValue: rollbackRepo },
        { provide: getRepositoryToken(ActivityLogEntity), useValue: activityRepo },
        { provide: getRepositoryToken(HyperVVMEntity), useValue: hypervVmRepo },
        { provide: getRepositoryToken(StandaloneServerEntity), useValue: physicalServerRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<MigrationProjectService>(MigrationProjectService);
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

      const [phaseArray] = phaseRepo.save.mock.calls[0] as [unknown[]];
      expect(Array.isArray(phaseArray)).toBe(true);
      expect(phaseArray).toHaveLength(11);
    });

    it('each generated phase carries the saved project id and starts as pending', async () => {
      await service.create(BASE_DTO);

      const [phaseArray] = phaseRepo.save.mock.calls[0] as [Array<{ migrationProjectId: string; status: string }>];
      for (const phase of phaseArray) {
        expect(phase.migrationProjectId).toBe(SAVED_PROJECT.id);
        expect(phase.status).toBe('pending');
      }
    });

    it('persists tenant ownership on generated phases and creation activity', async () => {
      await service.create(BASE_DTO, 'tenant-a');

      const [phaseArray] = phaseRepo.save.mock.calls[0] as [Array<{ tenantId?: string }>];
      expect(phaseArray.every((phase) => phase.tenantId === 'tenant-a')).toBe(true);
      expect(activityRepo.save).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a' }));
    });

    it('logs activity with details containing the project name', async () => {
      await service.create(BASE_DTO);

      expect(activityRepo.save).toHaveBeenCalledTimes(1);
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_CREATED',
          details: expect.stringContaining(SAVED_PROJECT.name),
        }),
      );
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

      await expect(service.findOne('nonexistent-id')).rejects.toThrow(NotFoundException);
    });

    it('NotFoundException message contains the requested id', async () => {
      projectRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('missing-uuid')).rejects.toThrow('missing-uuid');
    });
  });

  describe('tenant isolation', () => {
    it('writes the tenant boundary when creating a project', async () => {
      projectRepo.create.mockReturnValue(SAVED_PROJECT);
      projectRepo.save.mockResolvedValue(SAVED_PROJECT);

      await service.create(BASE_DTO, 'tenant-a');

      expect(projectRepo.create).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a' }));
    });

    it('includes the tenant boundary in list queries', async () => {
      await service.findAll(undefined, 'tenant-a');

      expect(projectRepo.find).toHaveBeenCalledWith({
        where: { tenantId: 'tenant-a' },
        order: { createdAt: 'DESC' },
      });
    });

    it('does not return a project through another tenant boundary', async () => {
      projectRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('proj-uuid-1', 'tenant-b')).rejects.toThrow(NotFoundException);
      expect(projectRepo.findOne).toHaveBeenCalledWith({ where: { id: 'proj-uuid-1', tenantId: 'tenant-b' } });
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

      const result = await service.updateStatus('proj-uuid-1', { status: 'executing' as never });
      expect(result.status).toBe('executing');
      expect(projectRepo.save).toHaveBeenCalledTimes(1);
    });

    it('also updates currentPhase when supplied in dto', async () => {
      const mutableProject = { ...SAVED_PROJECT };
      projectRepo.findOne.mockResolvedValue(mutableProject);
      projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'executing', currentPhase: 'inventory' });

      const result = await service.updateStatus('proj-uuid-1', {
        status: 'executing' as never,
        currentPhase: 'inventory' as never,
      });
      expect(result.currentPhase).toBe('inventory');
    });

    it('logs a STATUS_UPDATED activity entry', async () => {
      const mutableProject = { ...SAVED_PROJECT };
      projectRepo.findOne.mockResolvedValue(mutableProject);
      projectRepo.save.mockResolvedValue({ ...mutableProject, status: 'completed' });

      await service.updateStatus('proj-uuid-1', { status: 'completed' as never });
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STATUS_UPDATED' }),
      );
    });

    it('throws NotFoundException when project id does not exist', async () => {
      projectRepo.findOne.mockResolvedValue(null);
      await expect(
        service.updateStatus('bad-id', { status: 'executing' as never }),
      ).rejects.toThrow(NotFoundException);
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
      expect(taskRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          migrationProjectId: 'proj-uuid-1',
          status: 'pending',
          retryCount: 0,
        }),
      );
    });

    it('validates project ownership before a tenant-scoped task write', async () => {
      projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);
      taskRepo.create.mockReturnValue({ migrationProjectId: 'proj-uuid-1' });
      taskRepo.save.mockResolvedValue({ migrationProjectId: 'proj-uuid-1' });

      await service.createTask('proj-uuid-1', { title: 'Tenant task' }, 'tenant-a');

      expect(projectRepo.findOne).toHaveBeenCalledWith({ where: { id: 'proj-uuid-1', tenantId: 'tenant-a' } });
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
      taskRepo.save.mockImplementation((t: unknown) => Promise.resolve(t));

      const result = await service.updateTask('task-1', { status: 'in-progress' as never });
      expect((result as typeof existingTask & { startedAt?: Date }).startedAt).toBeDefined();
    });

    it('sets completedAt when status transitions to completed', async () => {
      const existingTask = { id: 'task-1', status: 'in-progress', retryCount: 0, startedAt: new Date() };
      taskRepo.findOneOrFail.mockResolvedValue(existingTask);
      taskRepo.save.mockImplementation((t: unknown) => Promise.resolve(t));

      const result = await service.updateTask('task-1', { status: 'completed' as never });
      expect((result as typeof existingTask & { completedAt?: Date }).completedAt).toBeDefined();
    });

    it('increments retryCount when status is retrying', async () => {
      const existingTask = { id: 'task-1', status: 'in-progress', retryCount: 2, startedAt: new Date() };
      taskRepo.findOneOrFail.mockResolvedValue(existingTask);
      taskRepo.save.mockImplementation((t: unknown) => Promise.resolve(t));

      const result = await service.updateTask('task-1', { status: 'retrying' as never });
      expect((result as typeof existingTask).retryCount).toBe(3);
    });

    it('validates the task parent before a tenant-scoped update', async () => {
      const existingTask = { id: 'task-1', migrationProjectId: 'proj-uuid-1', status: 'pending', retryCount: 0 };
      taskRepo.findOneOrFail.mockResolvedValue(existingTask);
      taskRepo.save.mockImplementation((t: unknown) => Promise.resolve(t));
      projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);

      await service.updateTask('task-1', { status: 'in-progress' as never }, 'tenant-a');

      expect(projectRepo.findOne).toHaveBeenCalledWith({ where: { id: 'proj-uuid-1', tenantId: 'tenant-a' } });
    });
  });

  // =========================================================================
  // createCheckpoint() and getCheckpoints()
  // =========================================================================
  describe('createCheckpoint', () => {
    it('saves checkpoint and logs activity', async () => {
      projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);
      const checkpointDto = {
        phase: 'validation' as never,
        label: 'Pre-cutover state',
        stateSnapshot: { vms: 5 },
      };
      const savedCheckpoint = { id: 'cp-1', ...checkpointDto, createdBy: 'eng-1', migrationProjectId: 'proj-uuid-1' };
      checkpointRepo.create.mockReturnValue(savedCheckpoint);
      checkpointRepo.save.mockResolvedValue(savedCheckpoint);

      const result = await service.createCheckpoint('proj-uuid-1', checkpointDto, 'eng-1');
      expect(result).toBe(savedCheckpoint);
      expect(checkpointRepo.create).toHaveBeenCalledWith(expect.objectContaining({ createdBy: 'eng-1' }));
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CHECKPOINT_CREATED', performedBy: 'eng-1' }),
      );
    });

    it('throws NotFoundException when project does not exist', async () => {
      projectRepo.findOne.mockResolvedValue(null);
      await expect(
        service.createCheckpoint('bad-id', {
          phase: 'validation' as never,
          label: 'x',
        }, 'eng-1'),
      ).rejects.toThrow(NotFoundException);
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

      const rollbackDto = { reason: 'Disk saturation', steps: [] };
      const savedRollback = { id: 'rb-1', ...rollbackDto, triggeredBy: 'eng-1', migrationProjectId: 'proj-uuid-1', status: 'pending' };
      rollbackRepo.create.mockReturnValue(savedRollback);
      rollbackRepo.save.mockResolvedValue(savedRollback);

      const result = await service.triggerRollback('proj-uuid-1', rollbackDto, 'eng-1');
      expect(result).toBe(savedRollback);
      expect(rollbackRepo.create).toHaveBeenCalledWith(expect.objectContaining({ triggeredBy: 'eng-1' }));
      expect(projectRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'rolled-back' }));
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ROLLBACK_TRIGGERED', performedBy: 'eng-1' }),
      );
    });

    it('throws NotFoundException when project does not exist', async () => {
      projectRepo.findOne.mockResolvedValue(null);
      await expect(
        service.triggerRollback('bad-id', { reason: 'test' }, 'eng-1'),
      ).rejects.toThrow(NotFoundException);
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
      phaseRepo.save.mockImplementation((e: unknown) => Promise.resolve(e));

      const result = await service.advancePhase('proj-uuid-1', 'discovery', 'eng-1');
      expect((result as typeof phaseEntity).status).toBe('in-progress');
      expect((result as typeof phaseEntity & { startedAt?: Date }).startedAt).toBeDefined();
    });

    it('transitions an in-progress phase to completed and logs activity', async () => {
      const phaseEntity = {
        id: 'ph-1', migrationProjectId: 'proj-uuid-1', phase: 'discovery',
        status: 'in-progress', startedAt: new Date(), completedAt: undefined, completionPercent: 50,
      };
      phaseRepo.findOne.mockResolvedValue(phaseEntity);
      phaseRepo.save.mockImplementation((e: unknown) => Promise.resolve(e));
      projectRepo.findOne.mockResolvedValue(SAVED_PROJECT);

      const result = await service.advancePhase('proj-uuid-1', 'discovery', 'eng-1');
      expect((result as typeof phaseEntity).status).toBe('completed');
      expect((result as typeof phaseEntity).completionPercent).toBe(100);
      expect(activityRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PHASE_COMPLETED' }),
      );
    });

    it('throws NotFoundException when phase does not exist', async () => {
      phaseRepo.findOne.mockResolvedValue(null);
      await expect(service.advancePhase('proj-uuid-1', 'discovery', 'eng-1')).rejects.toThrow(NotFoundException);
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
      expect(summary.activeProjects).toBe(2);   // executing + monitoring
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

    it('counts pending validations for the resolved project ids', async () => {
      projectRepo.find.mockResolvedValue([{ ...SAVED_PROJECT, id: 'proj-uuid-1' }]);
      activityRepo.find.mockResolvedValue([]);
      dataSource.query.mockResolvedValue([{ count: '3' }]);

      const summary = await service.getDashboardSummary();

      expect(summary.pendingValidations).toBe(3);
      expect(dataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM migration_validations'),
        [['proj-uuid-1'], 'pending'],
      );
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

    it('scopes recent activity to the resolved project ids, not the whole platform, when projectId is supplied', async () => {
      // Regression test: this previously filtered on
      // `{ migrationProjectId: undefined }`, which TypeORM treats as "no
      // filter", silently returning platform-wide activity for any
      // per-project dashboard request.
      projectRepo.find.mockResolvedValue([{ ...SAVED_PROJECT, id: 'proj-uuid-1' }]);
      activityRepo.find.mockResolvedValue([]);

      await service.getDashboardSummary('PRJ-001');

      expect(activityRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ migrationProjectId: In(['proj-uuid-1']) }),
        }),
      );
    });

    it('does not scope recent activity when no projectId is supplied', async () => {
      projectRepo.find.mockResolvedValue([]);
      activityRepo.find.mockResolvedValue([]);

      await service.getDashboardSummary();

      expect(activityRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    });

    it('scopes recent activity to tenant-owned projects without a project filter', async () => {
      projectRepo.find.mockResolvedValue([
        { ...SAVED_PROJECT, id: 'tenant-project-a', tenantId: 'tenant-a' },
      ]);
      activityRepo.find.mockResolvedValue([]);

      await service.getDashboardSummary(undefined, 'tenant-a');

      expect(projectRepo.find).toHaveBeenCalledWith({ where: { tenantId: 'tenant-a' } });
      expect(activityRepo.find).toHaveBeenCalledWith(expect.objectContaining({
        where: { migrationProjectId: In(['tenant-project-a']) },
      }));
    });
  });
});
