// ProWinTech Migration Suite — migration-center — migration project service
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { MigrationProjectEntity } from './entities/migration-project.entity';
import { MigrationPhaseEntity } from './entities/migration-phase.entity';
import { MigrationTaskEntity } from './entities/migration-task.entity';
import { MigrationCheckpointEntity } from './entities/migration-checkpoint.entity';
import { MigrationRollbackEntity } from './entities/migration-rollback.entity';
import { ActivityLogEntity } from './entities/activity-log.entity';
import { HyperVVMEntity } from '../hyperv-inventory/entities/hyperv-vm.entity';
import { StandaloneServerEntity } from '../standalone-inventory/entities/standalone-server.entity';
import { CreateMigrationProjectDto } from './dto/create-migration-project.dto';
import { UpdateProjectStatusDto } from './dto/update-project-status.dto';
import { CreateCheckpointDto } from './dto/create-checkpoint.dto';
import { TriggerRollbackDto } from './dto/trigger-rollback.dto';
import type { MigrationWorkflowPhase, MigrationDashboardSummary } from '@pwt-ms/types';

const WORKFLOW_PHASES: MigrationWorkflowPhase[] = [
  'discovery', 'inventory', 'dependency-analysis', 'risk-assessment',
  'migration-planning', 'validation', 'execution', 'monitoring',
  'verification', 'reporting', 'completion',
];

@Injectable()
export class MigrationProjectService {
  private readonly logger = new Logger(MigrationProjectService.name);

  constructor(
    @InjectRepository(MigrationProjectEntity) private readonly projectRepo: Repository<MigrationProjectEntity>,
    @InjectRepository(MigrationPhaseEntity) private readonly phaseRepo: Repository<MigrationPhaseEntity>,
    @InjectRepository(MigrationTaskEntity) private readonly taskRepo: Repository<MigrationTaskEntity>,
    @InjectRepository(MigrationCheckpointEntity) private readonly checkpointRepo: Repository<MigrationCheckpointEntity>,
    @InjectRepository(MigrationRollbackEntity) private readonly rollbackRepo: Repository<MigrationRollbackEntity>,
    @InjectRepository(ActivityLogEntity) private readonly activityRepo: Repository<ActivityLogEntity>,
    @InjectRepository(HyperVVMEntity) private readonly hypervVmRepo: Repository<HyperVVMEntity>,
    @InjectRepository(StandaloneServerEntity) private readonly physicalServerRepo: Repository<StandaloneServerEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateMigrationProjectDto, tenantId?: string): Promise<MigrationProjectEntity> {
    this.logger.log(`Creating migration project: ${dto.name}`);

    return this.projectRepo.manager.transaction(async (manager) => {
      const project = manager.create(MigrationProjectEntity, {
        projectId: dto.projectId,
        tenantId,
        name: dto.name,
        description: dto.description,
        scenario: dto.scenario,
        subScenario: dto.subScenario,
        categories: dto.categories,
        status: 'draft',
        currentPhase: 'discovery',
        sourceEnvironment: dto.sourceEnvironment,
        targetEnvironment: dto.targetEnvironment,
        assignedEngineerIds: dto.assignedEngineerIds ?? [],
        scheduledCutover: dto.scheduledCutover ? new Date(dto.scheduledCutover) : undefined,
        metadata: {},
      });

      const saved = await manager.save(MigrationProjectEntity, project);

      // Auto-create all workflow phases - in the same transaction as the
      // project itself, so a failure partway through never leaves a
      // project with zero phases (previously two independent saves).
      const phases = WORKFLOW_PHASES.map((phase) =>
        manager.create(MigrationPhaseEntity, {
          migrationProjectId: saved.id,
          ...(tenantId ? { tenantId } : {}),
          phase,
          status: 'pending',
          completionPercent: 0,
        }),
      );
      await manager.save(MigrationPhaseEntity, phases);

      await this.logActivity(saved.id, saved.name, 'PROJECT_CREATED', 'system', `Migration project "${saved.name}" created`, manager, tenantId);
      return saved;
    });
  }

  async findAll(projectId?: string, tenantId?: string): Promise<MigrationProjectEntity[]> {
    const where = { ...(projectId ? { projectId } : {}), ...(tenantId ? { tenantId } : {}) };
    return this.projectRepo.find({ where, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string, tenantId?: string): Promise<MigrationProjectEntity> {
    const project = await this.projectRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!project) throw new NotFoundException(`Migration project ${id} not found`);
    return project;
  }

  async updateStatus(id: string, dto: UpdateProjectStatusDto): Promise<MigrationProjectEntity> {
    const project = await this.findOne(id);
    project.status = dto.status;
    if (dto.currentPhase) project.currentPhase = dto.currentPhase;
    const saved = await this.projectRepo.save(project);
    await this.logActivity(id, project.name, 'STATUS_UPDATED', 'system', `Status changed to ${dto.status}`);
    return saved;
  }

  async getPhases(migrationProjectId: string, tenantId?: string): Promise<MigrationPhaseEntity[]> {
    if (tenantId) await this.findOne(migrationProjectId, tenantId);
    return this.phaseRepo.find({
      where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) },
      order: { createdAt: 'ASC' },
    });
  }

  async advancePhase(id: string, phase: MigrationWorkflowPhase, userId: string, tenantId?: string): Promise<MigrationPhaseEntity> {
    if (tenantId) await this.findOne(id, tenantId);
    const phaseEntity = await this.phaseRepo.findOne({ where: { migrationProjectId: id, phase, ...(tenantId ? { tenantId } : {}) } });
    if (!phaseEntity) throw new NotFoundException(`Phase ${phase} not found for project ${id}`);

    if (phaseEntity.status === 'pending') {
      phaseEntity.status = 'in-progress';
      phaseEntity.startedAt = new Date();
    } else if (phaseEntity.status === 'in-progress') {
      phaseEntity.status = 'completed';
      phaseEntity.completedAt = new Date();
      phaseEntity.completionPercent = 100;
      const project = await this.findOne(id, tenantId);
      await this.logActivity(id, project.name, 'PHASE_COMPLETED', userId, `Phase ${phase} completed`, undefined, tenantId);
    }

    return this.phaseRepo.save(phaseEntity);
  }

  async getTasks(migrationProjectId: string, phaseId?: string, tenantId?: string): Promise<MigrationTaskEntity[]> {
    if (tenantId) await this.findOne(migrationProjectId, tenantId);
    const where: Record<string, string> = { migrationProjectId };
    if (phaseId) where['phaseId'] = phaseId;
    return this.taskRepo.find({ where, order: { priority: 'DESC', createdAt: 'ASC' } });
  }

  async createTask(migrationProjectId: string, data: Partial<MigrationTaskEntity>, tenantId?: string): Promise<MigrationTaskEntity> {
    if (tenantId) await this.findOne(migrationProjectId, tenantId);
    const task = this.taskRepo.create({ ...data, migrationProjectId, ...(tenantId ? { tenantId } : {}), status: 'pending', retryCount: 0, metadata: {} });
    return this.taskRepo.save(task);
  }

  async updateTask(taskId: string, updates: Partial<MigrationTaskEntity>, tenantId?: string): Promise<MigrationTaskEntity> {
    const task = await this.taskRepo.findOneOrFail({ where: { id: taskId } });
    if (tenantId) await this.findOne(task.migrationProjectId, tenantId);

    // Explicit field mapping — id/migrationProjectId/phaseId (ownership/FK)
    // and startedAt/completedAt/retryCount (derived below from the status
    // transition, not caller-supplied) are never assignable from `updates`.
    if (updates.title !== undefined) task.title = updates.title;
    if (updates.description !== undefined) task.description = updates.description;
    if (updates.status !== undefined) task.status = updates.status;
    if (updates.assignedEngineerId !== undefined) task.assignedEngineerId = updates.assignedEngineerId;
    if (updates.priority !== undefined) task.priority = updates.priority;
    if (updates.dependsOnTaskIds !== undefined) task.dependsOnTaskIds = updates.dependsOnTaskIds;
    if (updates.estimatedMinutes !== undefined) task.estimatedMinutes = updates.estimatedMinutes;
    if (updates.actualMinutes !== undefined) task.actualMinutes = updates.actualMinutes;
    if (updates.errorMessage !== undefined) task.errorMessage = updates.errorMessage;
    if (updates.metadata !== undefined) task.metadata = updates.metadata;

    if (updates.status === 'in-progress' && !task.startedAt) task.startedAt = new Date();
    if (updates.status === 'completed') task.completedAt = new Date();
    if (updates.status === 'retrying') task.retryCount = (task.retryCount ?? 0) + 1;

    return this.taskRepo.save(task);
  }

  async createCheckpoint(migrationProjectId: string, dto: CreateCheckpointDto, createdBy: string, tenantId?: string): Promise<MigrationCheckpointEntity> {
    const project = await this.findOne(migrationProjectId, tenantId);
    const checkpoint = this.checkpointRepo.create({
      migrationProjectId,
      ...(tenantId ? { tenantId } : {}),
      phase: dto.phase,
      label: dto.label,
      stateSnapshot: dto.stateSnapshot ?? {},
      createdBy,
    });
    const saved = await this.checkpointRepo.save(checkpoint);
    await this.logActivity(migrationProjectId, project.name, 'CHECKPOINT_CREATED', createdBy, `Checkpoint "${dto.label}" saved at phase ${dto.phase}`, undefined, tenantId);
    return saved;
  }

  async getCheckpoints(migrationProjectId: string, tenantId?: string): Promise<MigrationCheckpointEntity[]> {
    if (tenantId) await this.findOne(migrationProjectId, tenantId);
    return this.checkpointRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async triggerRollback(migrationProjectId: string, dto: TriggerRollbackDto, triggeredBy: string, tenantId?: string): Promise<MigrationRollbackEntity> {
    const project = await this.findOne(migrationProjectId, tenantId);

    // In one transaction: previously the rollback record, the project's
    // status change, and the activity log entry were three independent
    // saves - a failure between them could leave a rollback record with
    // the project still showing its pre-rollback status, or vice versa.
    return this.projectRepo.manager.transaction(async (manager) => {
      const rollback = manager.create(MigrationRollbackEntity, {
        migrationProjectId,
        ...(tenantId ? { tenantId } : {}),
        triggeredBy,
        reason: dto.reason,
        checkpointId: dto.checkpointId,
        steps: dto.steps ?? [],
        status: 'pending',
      });
      const saved = await manager.save(MigrationRollbackEntity, rollback);

      project.status = 'rolled-back';
      await manager.save(MigrationProjectEntity, project);

      await this.logActivity(migrationProjectId, project.name, 'ROLLBACK_TRIGGERED', triggeredBy, dto.reason, manager, tenantId);
      return saved;
    });
  }

  async getRollbacks(migrationProjectId: string, tenantId?: string): Promise<MigrationRollbackEntity[]> {
    if (tenantId) await this.findOne(migrationProjectId, tenantId);
    return this.rollbackRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async getDashboardSummary(projectId?: string, tenantId?: string): Promise<MigrationDashboardSummary> {
    const where = { ...(projectId ? { projectId } : {}), ...(tenantId ? { tenantId } : {}) };
    const projects = await this.projectRepo.find({ where });

    // activity_log.migrationProjectId stores each project's UUID `id`, not
    // its separate `projectId` business key, so scoping recent activity to
    // "this project" means matching against the id(s) of the projects we
    // just resolved above (previously this filtered on
    // `{ migrationProjectId: undefined }`, which TypeORM treats as "no
    // filter" — every dashboard request silently got platform-wide activity
    // regardless of the requested projectId).
    const projectIds = projects.map((project) => project.id);
    const recentActivityWhere = tenantId
      ? { migrationProjectId: In(projectIds.length ? projectIds : ['__no_projects__']) }
      : (projectId ? { migrationProjectId: In(projectIds) } : {});
    const recentActivity = await this.activityRepo.find({
      where: recentActivityWhere,
      order: { timestamp: 'DESC' },
      take: 20,
    });

    const projectScope = projectIds.length ? { migrationProjectId: In(projectIds) } : { migrationProjectId: In(['__no_projects__']) };
    const [totalHyperv, discoveredHyperv, totalPhysical, discoveredPhysical, pendingValidations, failedTasks, completedTasks, rollbacksTriggered] = await Promise.all([
      this.hypervVmRepo.count({ where: projectScope }),
      this.hypervVmRepo.count({ where: { ...projectScope, presence: 'present' } }),
      this.physicalServerRepo.count({ where: projectScope }),
      this.physicalServerRepo.count({ where: { ...projectScope, discoveredAt: Not(IsNull()) } }),
      projectIds.length
        ? this.dataSource.query<{ count: string }[]>(
          'SELECT COUNT(*)::text AS count FROM migration_validations WHERE "migrationProjectId" = ANY($1) AND status = $2',
          [projectIds, 'pending'],
        ).then((rows) => Number(rows[0]?.count ?? 0))
        : Promise.resolve(0),
      this.taskRepo.count({ where: { ...projectScope, status: 'failed' } }),
      this.taskRepo.count({ where: { ...projectScope, status: 'completed' } }),
      this.rollbackRepo.count({ where: projectScope }),
    ]);

    return {
      activeProjects: projects.filter((p) => ['executing', 'monitoring', 'discovery', 'planning'].includes(p.status)).length,
      completedProjects: projects.filter((p) => p.status === 'completed').length,
      failedProjects: projects.filter((p) => p.status === 'failed').length,
      totalAssets: totalHyperv + totalPhysical,
      discoveredAssets: discoveredHyperv + discoveredPhysical,
      pendingValidations,
      failedTasks,
      completedTasks,
      rollbacksTriggered,
      avgRiskScore: projects.reduce((s, p) => s + (p.riskScore ?? 0), 0) / Math.max(projects.length, 1),
      estimatedTotalDowntimeMinutes: projects.reduce((s, p) => s + (p.estimatedDowntimeMinutes ?? 0), 0),
      recentActivity: recentActivity.map((a) => ({
        id: a.id,
        migrationProjectId: a.migrationProjectId ?? '',
        projectName: a.projectName ?? '',
        action: a.action,
        performedBy: a.performedBy,
        timestamp: a.timestamp,
        details: a.details,
      })),
    };
  }

  private async logActivity(
    migrationProjectId: string,
    projectName: string,
    action: string,
    performedBy: string,
    details?: string,
    manager?: EntityManager,
    tenantId?: string,
  ): Promise<void> {
    const entry = { migrationProjectId, projectName, action, performedBy, details, ...(tenantId ? { tenantId } : {}) };
    if (manager) {
      await manager.save(ActivityLogEntity, manager.create(ActivityLogEntity, entry));
    } else {
      await this.activityRepo.save(this.activityRepo.create(entry));
    }
  }
}
