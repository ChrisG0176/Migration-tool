// ProWinTech Migration Suite — hyperv-migration — service
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { HyperVMigrationPlanEntity } from './entities/hyperv-migration-plan.entity';
import { CreateHyperVPlanDto } from './dto/create-hyperv-plan.dto';
import { PlanEventEntity } from './entities/plan-event.entity';
import { PlanApprovalEntity } from './entities/plan-approval.entity';
import { hashPlan, MigrationEngine, type PlanState } from '@pwt-ms/migration-engine';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { evaluateHyperVPreflight, type InventoryHostSnapshot, type InventoryVmSnapshot } from './hyperv-migration.preflight';

/** Bull v3 job retention (ADR-004 / M0-05): completed 24 h or last 1000, failed 7 days. `age` is in seconds. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

@Injectable()
export class HyperVMigrationService {
  private readonly logger = new Logger(HyperVMigrationService.name);
  private readonly engine = new MigrationEngine();

  constructor(
    @InjectRepository(HyperVMigrationPlanEntity)
    private readonly planRepo: Repository<HyperVMigrationPlanEntity>,
    @InjectQueue('hyperv-migration') private readonly migrationQueue: Queue,
    @Optional() @InjectRepository(PlanEventEntity)
    private readonly eventRepo?: Repository<PlanEventEntity>,
    @Optional() @InjectRepository(PlanApprovalEntity)
    private readonly approvalRepo?: Repository<PlanApprovalEntity>,
    @Optional() private readonly inventoryClient?: InternalServiceClient,
  ) {}

  async createPlan(dto: CreateHyperVPlanDto): Promise<HyperVMigrationPlanEntity> {
    await this.validateInventoryReferences(dto);
    const plan = this.planRepo.create({
      migrationProjectId: dto.migrationProjectId,
      sourceHostId: dto.sourceHostId,
      targetHostId: dto.targetHostId,
      vmIds: dto.vmIds,
      method: dto.method,
      scheduledStart: dto.scheduledStart ? new Date(dto.scheduledStart) : undefined,
      estimatedDurationMinutes: dto.estimatedDurationMinutes ?? 0,
      storageMapping: dto.storageMapping ?? [],
      networkMapping: dto.networkMapping ?? [],
      validationChecks: this.buildDefaultValidationChecks(dto.method),
      rollbackPlan: [],
      status: 'pending',
    });
    const saved = await this.planRepo.save(plan);
    await this.recordEvent(saved.id, null, 'pending', 'plan-created');
    this.logger.log(`Hyper-V migration plan created: ${saved.id}`);
    return saved;
  }

  /** Resolve all inventory references before a plan is persisted. */
  private async validateInventoryReferences(dto: CreateHyperVPlanDto): Promise<void> {
    // Isolated unit tests can exercise persistence without a migration-center process.
    if (!this.inventoryClient) return;
    try {
      await Promise.all([
        this.inventoryClient.get('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(dto.sourceHostId)}`),
        this.inventoryClient.get('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(dto.targetHostId)}`),
        ...dto.vmIds.map((vmId) => this.inventoryClient!.get('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(vmId)}`)),
      ]);
    } catch {
      throw new BadRequestException('The migration plan references an unknown or unavailable Hyper-V host or VM');
    }
  }

  async executePlan(planId: string): Promise<{ jobId: string }> {
    const plan = await this.findOne(planId);
    await this.requireCurrentApproval(plan);
    if (plan.engineState && plan.engineState !== 'approved') {
      throw new ConflictException(`Plan ${planId} is not approved for execution (state=${plan.engineState})`);
    }
    // See standalone-migration.service.ts#executePlan for the rationale: a
    // duplicate/retried request must not enqueue a second job against a plan
    // that is already running.
    if (plan.status === 'in-progress') {
      throw new ConflictException(`Plan ${planId} is already executing`);
    }
    plan.status = 'in-progress';
    if (plan.engineState) plan.engineState = this.engine.transition(this.enginePlan(plan), 'executing').state;
    await this.planRepo.save(plan);
    await this.recordEvent(plan.id, 'pending', 'in-progress', 'execution-requested');
    const job = await this.migrationQueue.add('execute-plan', { planId }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      ...JOB_RETENTION,
    });
    this.logger.log(`Hyper-V migration plan ${planId} queued for execution, jobId=${job.id}`);
    return { jobId: String(job.id) };
  }

  async approvePlan(planId: string, approverId: string, role: string): Promise<PlanApprovalEntity> {
    if (role !== 'admin') throw new ConflictException('Only an admin can approve a migration plan');
    const plan = await this.findOne(planId);
    if (!this.approvalRepo) throw new Error('Plan approval repository is not configured');
    const planHash = this.planHash(plan);
    const approved = this.engine.approve(this.enginePlan(plan, planHash), approverId, role);
    if (plan.engineState) plan.engineState = approved.state;
    const approval = await this.approvalRepo.save({ planId, approverId, role, approvedAt: new Date(), planHash });
    if (plan.engineState) await this.planRepo.save(plan);
    await this.recordEvent(planId, plan.status, plan.status, 'plan-approved');
    return approval;
  }

  private async requireCurrentApproval(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!this.approvalRepo) return;
    const approval = await this.approvalRepo.findOne({ where: { planId: plan.id }, order: { approvedAt: 'DESC' } });
    if (!approval || approval.planHash !== this.planHash(plan)) {
      throw new ConflictException(`Plan ${plan.id} requires a current administrator approval`);
    }
  }

  private enginePlan(plan: HyperVMigrationPlanEntity, planHash = this.planHash(plan)) {
    return { id: plan.id, state: (plan.engineState ?? 'awaiting-approval') as PlanState, planHash, approval: null, steps: [], validationEvidence: [] };
  }

  private planHash(plan: HyperVMigrationPlanEntity): string {
    return hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceHostId: plan.sourceHostId, targetHostId: plan.targetHostId, vmIds: plan.vmIds, method: plan.method, storageMapping: plan.storageMapping, networkMapping: plan.networkMapping });
  }

  private async recordEvent(planId: string, fromState: string | null, toState: string, eventType: string): Promise<void> {
    if (!this.eventRepo) return;
    await this.eventRepo.save({ planId, fromState, toState, eventType, actorId: null, details: {} });
  }

  async pausePlan(planId: string): Promise<HyperVMigrationPlanEntity> {
    const plan = await this.findOne(planId);
    plan.status = 'paused';
    return this.planRepo.save(plan);
  }

  async rollbackPlan(planId: string): Promise<HyperVMigrationPlanEntity> {
    const plan = await this.findOne(planId);
    plan.status = 'rolled-back';
    return this.planRepo.save(plan);
  }

  async findAll(migrationProjectId: string): Promise<HyperVMigrationPlanEntity[]> {
    return this.planRepo.find({ where: { migrationProjectId }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<HyperVMigrationPlanEntity> {
    const plan = await this.planRepo.findOne({ where: { id } });
    if (!plan) throw new NotFoundException(`Hyper-V migration plan ${id} not found`);
    return plan;
  }

  /** Read-only preflight over the latest inventory snapshots; it never executes a migration. */
  async preflightPlan(planId: string) {
    const plan = await this.findOne(planId);
    if (!this.inventoryClient) return evaluateHyperVPreflight({ plan, vms: [] });
    try {
      const [sourceHost, targetHost, ...vms] = await Promise.all([
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.sourceHostId)}`),
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.targetHostId)}`),
        ...plan.vmIds.map((vmId) => this.inventoryClient!.get<InventoryVmSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(vmId)}`)),
      ]);
      return evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms });
    } catch {
      return evaluateHyperVPreflight({ plan, vms: [] });
    }
  }

  private buildDefaultValidationChecks(method: string): string[] {
    const common = [
      'Source VM is powered off or in correct state',
      'Target host has sufficient RAM',
      'Target host has sufficient disk space',
      'Network switch mapping is validated',
      'Storage path is accessible on target',
    ];
    if (method === 'live-migration') {
      return [...common, 'Live Migration feature is enabled', 'Network bandwidth ≥ 1 Gbps', 'Hyper-V replica not active'];
    }
    if (method === 'shared-nothing-live') {
      return [...common, 'SMB Direct or Ethernet available', 'Storage migration path accessible'];
    }
    return common;
  }
}
