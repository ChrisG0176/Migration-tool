// ProWinTech Migration Suite — migration-center — migration project service
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { MigrationProjectEntity } from './entities/migration-project.entity';
import { MigrationPhaseEntity } from './entities/migration-phase.entity';
import { MigrationTaskEntity } from './entities/migration-task.entity';
import { MigrationCheckpointEntity } from './entities/migration-checkpoint.entity';
import { MigrationRollbackEntity } from './entities/migration-rollback.entity';
import { ActivityLogEntity } from './entities/activity-log.entity';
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
  ) {}

  async create(dto: CreateMigrationProjectDto): Promise<MigrationProjectEntity> {
    this.logger.log(`Creating migration project: ${dto.name}`);

    return this.projectRepo.manager.transaction(async (manager) => {
      const project = manager.create(MigrationProjectEntity, {
        projectId: dto.projectId,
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
          phase,
          status: 'pending',
          completionPercent: 0,
        }),
      );
      await manager.save(MigrationPhaseEntity, phases);

      await this.logActivity(saved.id, saved.name, 'PROJECT_CREATED', 'system', `Migration project "${saved.name}" created`, manager);
      return saved;
    });
  }

  async findAll(projectId?: string): Promise<MigrationProjectEntity[]> {
    const where = projectId ? { projectId } : {};
    return this.projectRepo.find({ where, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<MigrationProjectEntity> {
    const project = await this.projectRepo.findOne({ where: { id } });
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

  async getPhases(migrationProjectId: string): Promise<MigrationPhaseEntity[]> {
    return this.phaseRepo.find({
      where: { migrationProjectId },
      order: { createdAt: 'ASC' },
    });
  }

  async advancePhase(id: string, phase: MigrationWorkflowPhase, userId: string): Promise<MigrationPhaseEntity> {
    const phaseEntity = await this.phaseRepo.findOne({ where: { migrationProjectId: id, phase } });
    if (!phaseEntity) throw new NotFoundException(`Phase ${phase} not found for project ${id}`);

    if (phaseEntity.status === 'pending') {
      phaseEntity.status = 'in-progress';
      phaseEntity.startedAt = new Date();
    } else if (phaseEntity.status === 'in-progress') {
      phaseEntity.status = 'completed';
      phaseEntity.completedAt = new Date();
      phaseEntity.completionPercent = 100;
      const project = await this.findOne(id);
      await this.logActivity(id, project.name, 'PHASE_COMPLETED', userId, `Phase ${phase} completed`);
    }

    return this.phaseRepo.save(phaseEntity);
  }

  async getTasks(migrationProjectId: string, phaseId?: string): Promise<MigrationTaskEntity[]> {
    const where: Record<string, string> = { migrationProjectId };
    if (phaseId) where['phaseId'] = phaseId;
    return this.taskRepo.find({ where, order: { priority: 'DESC', createdAt: 'ASC' } });
  }

  async createTask(migrationProjectId: string, data: Partial<MigrationTaskEntity>): Promise<MigrationTaskEntity> {
    const task = this.taskRepo.create({ ...data, migrationProjectId, status: 'pending', retryCount: 0, metadata: {} });
    return this.taskRepo.save(task);
  }

  async updateTask(taskId: string, updates: Partial<MigrationTaskEntity>): Promise<MigrationTaskEntity> {
    const task = await this.taskRepo.findOneOrFail({ where: { id: taskId } });
    Object.assign(task, updates);

    if (updates.status === 'in-progress' && !task.startedAt) task.startedAt = new Date();
    if (updates.status === 'completed') task.completedAt = new Date();
    if (updates.status === 'retrying') task.retryCount = (task.retryCount ?? 0) + 1;

    return this.taskRepo.save(task);
  }

  async createCheckpoint(migrationProjectId: string, dto: CreateCheckpointDto): Promise<MigrationCheckpointEntity> {
    const project = await this.findOne(migrationProjectId);
    const checkpoint = this.checkpointRepo.create({
      migrationProjectId,
      phase: dto.phase,
      label: dto.label,
      stateSnapshot: dto.stateSnapshot ?? {},
      createdBy: dto.createdBy,
    });
    const saved = await this.checkpointRepo.save(checkpoint);
    await this.logActivity(migrationProjectId, project.name, 'CHECKPOINT_CREATED', dto.createdBy, `Checkpoint "${dto.label}" saved at phase ${dto.phase}`);
    return saved;
  }

  async getCheckpoints(migrationProjectId: string): Promise<MigrationCheckpointEntity[]> {
    return this.checkpointRepo.find({ where: { migrationProjectId }, order: { createdAt: 'DESC' } });
  }

  async triggerRollback(migrationProjectId: string, dto: TriggerRollbackDto): Promise<MigrationRollbackEntity> {
    const project = await this.findOne(migrationProjectId);

    // In one transaction: previously the rollback record, the project's
    // status change, and the activity log entry were three independent
    // saves - a failure between them could leave a rollback record with
    // the project still showing its pre-rollback status, or vice versa.
    return this.projectRepo.manager.transaction(async (manager) => {
      const rollback = manager.create(MigrationRollbackEntity, {
        migrationProjectId,
        triggeredBy: dto.triggeredBy,
        reason: dto.reason,
        checkpointId: dto.checkpointId,
        steps: dto.steps ?? [],
        status: 'pending',
      });
      const saved = await manager.save(MigrationRollbackEntity, rollback);

      project.status = 'rolled-back';
      await manager.save(MigrationProjectEntity, project);

      await this.logActivity(migrationProjectId, project.name, 'ROLLBACK_TRIGGERED', dto.triggeredBy, dto.reason, manager);
      return saved;
    });
  }

  async getRollbacks(migrationProjectId: string): Promise<MigrationRollbackEntity[]> {
    return this.rollbackRepo.find({ where: { migrationProjectId }, order: { createdAt: 'DESC' } });
  }

  async getDashboardSummary(projectId?: string): Promise<MigrationDashboardSummary> {
    const where = projectId ? { projectId } : {};
    const projects = await this.projectRepo.find({ where });

    const recentActivity = await this.activityRepo.find({
      where: projectId ? { migrationProjectId: undefined } : {},
      order: { timestamp: 'DESC' },
      take: 20,
    });

    return {
      activeProjects: projects.filter((p) => ['executing', 'monitoring', 'discovery', 'planning'].includes(p.status)).length,
      completedProjects: projects.filter((p) => p.status === 'completed').length,
      failedProjects: projects.filter((p) => p.status === 'failed').length,
      totalAssets: 0,
      discoveredAssets: 0,
      pendingValidations: 0,
      failedTasks: 0,
      completedTasks: 0,
      rollbacksTriggered: 0,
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
  ): Promise<void> {
    const entry = { migrationProjectId, projectName, action, performedBy, details };
    if (manager) {
      await manager.save(ActivityLogEntity, manager.create(ActivityLogEntity, entry));
    } else {
      await this.activityRepo.save(this.activityRepo.create(entry));
    }
  }
}
