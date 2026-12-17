// ProWinTech Migration Suite — standalone-migration service
import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { StandaloneMigrationPlanEntity } from './entities/standalone-migration-plan.entity';
import { CreateStandalonePlanDto } from './dto/create-standalone-plan.dto';
import type { MigrationPhaseStatus, RollbackStep } from '@pwt-ms/types';
import { PlanEventEntity } from './entities/plan-event.entity';
import { PlanApprovalEntity } from './entities/plan-approval.entity';
import { executionIdForPlan, hashPlan, MigrationEngine, type PlanState } from '@pwt-ms/migration-engine';
import { AuditService } from '@pwt-ms/audit';
import { InternalServiceClient } from '@pwt-ms/internal-auth';

/** Bull v3 job retention (ADR-004 / M0-05): completed 24 h or last 1000, failed 7 days. `age` is in seconds. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

export interface JobStatusResult {
  jobId: string;
  status: string;
  progress: number;
  planId?: string;
  error?: string;
}

@Injectable()
export class StandaloneMigrationService {
  private readonly logger = new Logger(StandaloneMigrationService.name);
  private readonly engine = new MigrationEngine();

  constructor(
    @InjectRepository(StandaloneMigrationPlanEntity)
    private readonly planRepo: Repository<StandaloneMigrationPlanEntity>,
    @InjectQueue('standalone-migration') private readonly queue: Queue,
    @Optional() @InjectRepository(PlanEventEntity)
    private readonly eventRepo?: Repository<PlanEventEntity>,
    @Optional() @InjectRepository(PlanApprovalEntity)
    private readonly approvalRepo?: Repository<PlanApprovalEntity>,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly validationClient?: InternalServiceClient,
  ) {}

  async createPlan(dto: CreateStandalonePlanDto, tenantId?: string): Promise<StandaloneMigrationPlanEntity> {
    const plan = this.planRepo.create({
      migrationProjectId: dto.migrationProjectId,
      tenantId: tenantId ?? null,
      sourceServerId: dto.sourceServerId,
      targetType: dto.targetType,
      targetSpec: dto.targetSpec,
      rolesToMigrate: dto.rolesToMigrate ?? [],
      applicationsToMigrate: dto.applicationsToMigrate ?? [],
      estimatedDurationMinutes: dto.estimatedDurationMinutes ?? 0,
      bandwidthRequiredMbps: dto.bandwidthRequiredMbps,
      storageRequiredGb: dto.storageRequiredGb ?? 0,
      networkMapping: dto.networkMapping ?? [],
      validationChecks: this.buildValidationChecks(dto.targetType),
      rollbackPlan: this.buildRollbackPlan(dto.targetType),
      status: 'pending',
    });

    const saved = await this.planRepo.save(plan);
    await this.recordEvent(saved.id, null, 'pending', 'plan-created');
    await this.audit?.record({ actor: { id: 'system:standalone-migration' }, action: 'standalone.plan.created', outcome: 'success', target: { type: 'migration-plan', id: saved.id }, details: { migrationProjectId: saved.migrationProjectId } });
    this.logger.log(`Standalone migration plan created: ${saved.id}`);
    return saved;
  }

  async executePlan(planId: string, tenantId?: string): Promise<{ jobId: string }> {
    const plan = await this.findOne(planId, tenantId);
    await this.requireCurrentApproval(plan);
    if (plan.engineState && plan.engineState !== 'approved') {
      throw new ConflictException(`Plan ${planId} is not approved for execution (state=${plan.engineState})`);
    }
    // Without this check, a double-click, a retried request from a flaky
    // client, or two browser tabs each calling execute in quick succession
    // would enqueue two independent jobs against the same plan — both
    // processor runs would independently perform the (non-idempotent, once
    // real infrastructure calls are wired in) migration steps and race to
    // save the final status.
    if (plan.status === 'in-progress') {
      throw new ConflictException(`Plan ${planId} is already executing`);
    }
    const executionId = plan.executionId ?? executionIdForPlan(plan.id, this.planHash(plan));
    await this.runValidation(plan, 'pre', executionId);
    plan.executionId = executionId;
    plan.status = 'in-progress';
    if (plan.engineState) plan.engineState = this.engine.transition(this.enginePlan(plan), 'executing').state;
    await this.planRepo.save(plan);
    await this.recordEvent(plan.id, 'pending', 'in-progress', 'execution-requested');
    await this.audit?.record({ actor: { id: 'system:standalone-migration' }, action: 'standalone.plan.execution-requested', outcome: 'success', target: { type: 'migration-plan', id: plan.id }, details: { migrationProjectId: plan.migrationProjectId } });
    const job = await this.queue.add('execute-standalone', { planId, executionId, ...(tenantId ? { tenantId } : {}) }, { attempts: 1, ...JOB_RETENTION });
    return { jobId: String(job.id) };
  }

  async resumePlan(planId: string, tenantId?: string): Promise<{ jobId: string }> {
    const plan = await this.findOne(planId, tenantId);
    await this.requireCurrentApproval(plan);
    const previousStatus = plan.status;
    if (plan.status !== 'failed' && plan.status !== 'paused') {
      throw new ConflictException(`Plan ${planId} is not resumable (status=${plan.status})`);
    }
    if (plan.engineState === 'failed') {
      plan.engineState = this.engine.transition(this.enginePlan(plan), 'executing').state;
    } else if (plan.engineState && plan.engineState !== 'executing') {
      throw new ConflictException(`Plan ${planId} is not resumable (state=${plan.engineState})`);
    }
    const executionId = plan.executionId ?? executionIdForPlan(plan.id, this.planHash(plan));
    await this.runValidation(plan, 'pre', executionId);
    plan.executionId = executionId;
    plan.status = 'in-progress';
    await this.planRepo.save(plan);
    await this.recordEvent(plan.id, previousStatus, 'in-progress', 'execution-resumed');
    await this.audit?.record({ actor: { id: 'system:standalone-migration' }, action: 'standalone.plan.execution-resumed', outcome: 'success', target: { type: 'migration-plan', id: plan.id }, details: { previousStatus, migrationProjectId: plan.migrationProjectId } });
    const job = await this.queue.add('execute-standalone', { planId, executionId, ...(tenantId ? { tenantId } : {}) }, { attempts: 1, ...JOB_RETENTION });
    return { jobId: String(job.id) };
  }

  private async recordEvent(planId: string, fromState: string | null, toState: string, eventType: string): Promise<void> {
    if (!this.eventRepo) return;
    await this.eventRepo.save({ planId, fromState, toState, eventType, actorId: null, details: {} });
  }

  async approvePlan(planId: string, approverId: string, role: string, tenantId?: string): Promise<PlanApprovalEntity> {
    if (role !== 'admin') throw new ConflictException('Only an admin can approve a migration plan');
    const plan = await this.findOne(planId, tenantId);
    if (!this.approvalRepo) throw new Error('Plan approval repository is not configured');
    const planHash = this.planHash(plan);
    const approved = this.engine.approve(this.enginePlan(plan, planHash), approverId, role);
    plan.engineState = approved.state;
    const approval = await this.approvalRepo.save({ planId, approverId, role, approvedAt: new Date(), planHash });
    await this.planRepo.save(plan);
    await this.recordEvent(planId, plan.status, plan.status, 'plan-approved');
    await this.audit?.record({ actor: { id: approverId, roles: [role] }, action: 'standalone.plan.approved', outcome: 'success', target: { type: 'migration-plan', id: planId }, details: { role } });
    return approval;
  }

  private async requireCurrentApproval(plan: StandaloneMigrationPlanEntity): Promise<void> {
    if (!this.approvalRepo) return;
    const approval = await this.approvalRepo.findOne({ where: { planId: plan.id }, order: { approvedAt: 'DESC' } });
    if (!approval || approval.planHash !== this.planHash(plan)) {
      throw new ConflictException(`Plan ${plan.id} requires a current administrator approval`);
    }
  }

  private async runValidation(plan: StandaloneMigrationPlanEntity, phase: 'pre' | 'post', executionId: string): Promise<void> {
    if (!this.validationClient) {
      throw new ConflictException(`${phase}-migration validation infrastructure is unavailable; execution is blocked`);
    }
    let result: { status: 'passed' | 'failed' | 'unknown'; failureKind?: 'validation' | 'infrastructure' };
    try {
      result = await this.validationClient.post('validation', `/internal/validation/plans/${encodeURIComponent(plan.id)}/run`, {
        migrationProjectId: plan.migrationProjectId,
        executionId,
        validationPhase: phase,
        tenantId: plan.tenantId ?? undefined,
      });
    } catch {
      throw new ConflictException(`${phase}-migration validation infrastructure error; execution is blocked`);
    }
    if (result.status !== 'passed') {
      throw new ConflictException(`${phase}-migration validation ${result.failureKind ?? 'validation'} failure; execution is blocked`);
    }
  }

  private planHash(plan: StandaloneMigrationPlanEntity): string {
    return hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceServerId: plan.sourceServerId, targetType: plan.targetType, targetSpec: plan.targetSpec, rolesToMigrate: plan.rolesToMigrate, applicationsToMigrate: plan.applicationsToMigrate, networkMapping: plan.networkMapping });
  }

  private enginePlan(plan: StandaloneMigrationPlanEntity, planHash = this.planHash(plan)) {
    return { id: plan.id, state: (plan.engineState ?? 'awaiting-approval') as PlanState, planHash, approval: null, steps: [], validationEvidence: [] };
  }

  async getJobStatus(jobId: string, tenantId?: string): Promise<JobStatusResult> {
    const job = await this.queue.getJob(jobId);
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);
    const state = await job.getState();
    const progress = typeof job.progress() === 'number' ? (job.progress() as number) : 0;
    const result = {
      jobId,
      status: state,
      progress,
      planId: (job.data as { planId?: string }).planId,
      error: job.failedReason ?? undefined,
    };
    if (tenantId && result.planId) await this.findOne(result.planId, tenantId);
    return result;
  }

  async updateStatus(planId: string, status: MigrationPhaseStatus): Promise<StandaloneMigrationPlanEntity> {
    const plan = await this.findOne(planId);
    plan.status = status;
    return this.planRepo.save(plan);
  }

  async findAll(migrationProjectId: string, tenantId?: string): Promise<StandaloneMigrationPlanEntity[]> {
    return this.planRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string, tenantId?: string): Promise<StandaloneMigrationPlanEntity> {
    const plan = await this.planRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!plan) throw new NotFoundException(`Standalone migration plan ${id} not found`);
    return plan;
  }

  private buildValidationChecks(targetType: string): string[] {
    const common = [
      'Source server is accessible',
      'Target environment has sufficient storage',
      'Network connectivity between source and target',
      'Required roles and features are supported on target',
      'License compatibility verified',
    ];
    if (targetType === 'azure') {
      return [...common, 'Azure subscription has sufficient quota', 'VNet peering configured', 'Azure Migrate assessment complete'];
    }
    if (targetType === 'aws') {
      return [...common, 'AWS account has sufficient limits', 'VPC configured', 'AWS Application Migration Service ready'];
    }
    if (['vmware', 'hyperv'].includes(targetType)) {
      return [...common, 'Hypervisor host has sufficient resources', 'Virtual network mapped', 'Storage datastore/pool accessible'];
    }
    return common;
  }

  private buildRollbackPlan(targetType: string): RollbackStep[] {
    const common: RollbackStep[] = [
      { order: 1, action: 'Stop all services on target environment', estimatedMinutes: 5, responsibleRole: 'migration-engineer' },
      { order: 2, action: 'Restore pre-migration snapshot on source server', estimatedMinutes: 30, responsibleRole: 'migration-engineer' },
      { order: 3, action: 'Verify source server connectivity and service health', estimatedMinutes: 10, responsibleRole: 'migration-engineer' },
      { order: 4, action: 'Update DNS and load-balancer records to point to source', estimatedMinutes: 10, responsibleRole: 'network-engineer' },
      { order: 5, action: 'Notify stakeholders of rollback completion', estimatedMinutes: 5, responsibleRole: 'project-manager' },
    ];
    if (['azure', 'aws', 'gcp'].includes(targetType)) {
      return [
        ...common,
        {
          order: 6,
          action: 'Deallocate cloud resources to avoid ongoing costs',
          command: targetType === 'azure' ? 'az vm deallocate --ids $VM_ID' : undefined,
          estimatedMinutes: 5,
          responsibleRole: 'cloud-engineer',
        },
      ];
    }
    return common;
  }
}
