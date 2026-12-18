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
import { MigrationStepEntity } from './entities/migration-step.entity';
import { executionIdForPlan, hashPlan, MigrationEngine, type PlanState } from '@pwt-ms/migration-engine';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { AuditService } from '@pwt-ms/audit';
import { evaluateHyperVPreflight, type InventoryHostSnapshot, type InventoryVmSnapshot } from './hyperv-migration.preflight';
import { WinRmHyperVCapabilityProbe } from './hyperv-capability-probe';
import { createHyperVInventorySnapshot, isInventorySnapshotFresh, isInventorySnapshotValid, type HyperVInventorySnapshot } from './hyperv-inventory-snapshot';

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
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly capabilityProbe?: WinRmHyperVCapabilityProbe,
    @Optional() private readonly validationClient?: InternalServiceClient,
    @Optional() @InjectRepository(MigrationStepEntity)
    private readonly stepRepo?: Repository<MigrationStepEntity>,
  ) {}

  async createPlan(dto: CreateHyperVPlanDto, tenantId?: string): Promise<HyperVMigrationPlanEntity> {
    const inventorySnapshot = await this.validateInventoryReferences(dto, tenantId);
    const plan = this.planRepo.create({
      migrationProjectId: dto.migrationProjectId,
      tenantId: tenantId ?? null,
      sourceHostId: dto.sourceHostId,
      targetHostId: dto.targetHostId,
      vmIds: dto.vmIds,
      method: dto.method,
      transferPath: dto.transferPath?.trim() || null,
      scheduledStart: dto.scheduledStart ? new Date(dto.scheduledStart) : undefined,
      estimatedDurationMinutes: dto.estimatedDurationMinutes ?? 0,
      storageMapping: dto.storageMapping ?? [],
      networkMapping: dto.networkMapping ?? [],
      inventorySnapshot,
      validationChecks: this.buildDefaultValidationChecks(dto.method),
      rollbackPlan: [],
      status: 'pending',
    });
    const saved = await this.planRepo.save(plan);
    await this.recordEvent(saved.id, null, 'pending', 'plan-created');
    await this.audit?.record({ actor: { id: 'system:hyperv-migration' }, action: 'hyperv.plan.created', outcome: 'success', target: { type: 'migration-plan', id: saved.id }, details: { migrationProjectId: saved.migrationProjectId } });
    this.logger.log(`Hyper-V migration plan created: ${saved.id}`);
    return saved;
  }

  /** Resolve all inventory references before a plan is persisted. */
  private async validateInventoryReferences(dto: CreateHyperVPlanDto, tenantId?: string): Promise<HyperVInventorySnapshot | null> {
    if (dto.method === 'export-import' && !dto.transferPath?.trim()) {
      throw new BadRequestException('Export/import plans require an operator-provisioned transfer path');
    }
    // Isolated unit tests can exercise persistence without a migration-center process.
    if (!this.inventoryClient) return null;
    try {
      if (dto.sourceHostId === dto.targetHostId) throw new BadRequestException('The source and target Hyper-V hosts must be different');
      if (new Set(dto.vmIds).size !== dto.vmIds.length) throw new BadRequestException('A migration plan cannot contain duplicate VM references');
      if (dto.vmIds.length === 0) throw new BadRequestException('A migration plan must select at least one VM');

      const [sourceHost, targetHost, ...vmSnapshots] = await Promise.all([
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(dto.sourceHostId)}`, tenantId ? { query: { tenantId } } : {}),
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(dto.targetHostId)}`, tenantId ? { query: { tenantId } } : {}),
        ...dto.vmIds.map((vmId) => this.inventoryClient!.get('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(vmId)}`, tenantId ? { query: { tenantId } } : {})),
      ]);

      if (sourceHost.host.id !== dto.sourceHostId || targetHost.host.id !== dto.targetHostId) {
        throw new BadRequestException('The inventory snapshot does not match the selected source or target host');
      }
      const missingOrForeignVm = (vmSnapshots as InventoryVmSnapshot[]).find((snapshot) =>
        snapshot.vm.hostId !== dto.sourceHostId || snapshot.host.id !== dto.sourceHostId || !dto.vmIds.includes(snapshot.vm.id));
      if (missingOrForeignVm || vmSnapshots.length !== dto.vmIds.length) {
        throw new BadRequestException('Every selected VM must exist on the selected source Hyper-V host');
      }

      const sourceSwitches = new Set(sourceHost.switches.map((item) => item.name));
      const targetSwitches = new Set(targetHost.switches.map((item) => item.name));
      const invalidNetwork = (dto.networkMapping ?? []).find((mapping) =>
        !sourceSwitches.has(mapping.sourceSwitch) || !targetSwitches.has(mapping.targetSwitch));
      if (invalidNetwork) throw new BadRequestException('A network mapping references a switch absent from the inventory snapshots');

      const sourceStorage = new Set(sourceHost.host.storagePools.flatMap((pool) => [pool.name, pool.path].filter((value): value is string => Boolean(value))));
      const targetStorage = new Set(targetHost.host.storagePools.flatMap((pool) => [pool.name, pool.path].filter((value): value is string => Boolean(value))));
      const invalidStorage = (dto.storageMapping ?? []).find((mapping) =>
        !sourceStorage.has(mapping.sourceStoragePool) || !targetStorage.has(mapping.targetStoragePool));
      if (invalidStorage) throw new BadRequestException('A storage mapping references a pool absent from the inventory snapshots');
      return createHyperVInventorySnapshot({ sourceHost, targetHost, vms: vmSnapshots });
    } catch (error: unknown) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('The migration plan references an unknown or unavailable Hyper-V host or VM');
    }
  }

  async executePlan(planId: string, tenantId?: string): Promise<{ jobId: string }> {
    const plan = await this.findOne(planId, tenantId);
    this.assertExecutableInventorySnapshot(plan);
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
    const executionId = plan.executionId ?? executionIdForPlan(plan.id, this.planHash(plan));
    await this.runValidation(plan, 'pre', executionId);
    plan.executionId = executionId;
    // When the migration-center client is configured, execution is gated by a
    // fresh inventory preflight.  A stale, failed, or unknown report must not
    // reach a mutating worker; isolated unit tests without the client retain
    // the queue contract and the worker still fails closed at its backend
    // boundary.
    if (this.inventoryClient) {
      const preflight = await this.preflightPlan(planId, tenantId);
      if (!preflight.strategy.eligible) {
        throw new ConflictException(
          `Plan ${planId} is blocked by Hyper-V preflight: ${preflight.strategy.blockingCheckIds.join(', ') || 'unknown evidence'}`,
        );
      }
    }
    plan.status = 'in-progress';
    if (plan.engineState) plan.engineState = this.engine.transition(this.enginePlan(plan), 'executing').state;
    await this.planRepo.save(plan);
    await this.recordEvent(plan.id, 'pending', 'in-progress', 'execution-requested');
    await this.audit?.record({ actor: { id: 'system:hyperv-migration' }, action: 'hyperv.plan.execution-requested', outcome: 'success', target: { type: 'migration-plan', id: plan.id }, details: { migrationProjectId: plan.migrationProjectId } });
    const job = await this.migrationQueue.add('execute-plan', { planId, executionId, ...(tenantId ? { tenantId } : {}) }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      ...JOB_RETENTION,
    });
    this.logger.log(`Hyper-V migration plan ${planId} queued for execution, jobId=${job.id}`);
    return { jobId: String(job.id) };
  }

  async resumePlan(planId: string, tenantId?: string): Promise<{ jobId: string }> {
    const plan = await this.findOne(planId, tenantId);
    this.assertExecutableInventorySnapshot(plan);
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
    await this.audit?.record({ actor: { id: 'system:hyperv-migration' }, action: 'hyperv.plan.execution-resumed', outcome: 'success', target: { type: 'migration-plan', id: plan.id }, details: { previousStatus, migrationProjectId: plan.migrationProjectId } });
    const job = await this.migrationQueue.add('execute-plan', { planId, executionId, ...(tenantId ? { tenantId } : {}) }, {
      attempts: 1,
      backoff: { type: 'exponential', delay: 5000 },
      ...JOB_RETENTION,
    });
    return { jobId: String(job.id) };
  }

  async approvePlan(planId: string, approverId: string, role: string, tenantId?: string): Promise<PlanApprovalEntity> {
    if (role !== 'admin') throw new ConflictException('Only an admin can approve a migration plan');
    const plan = await this.findOne(planId, tenantId);
    if (!this.approvalRepo) throw new Error('Plan approval repository is not configured');
    const planHash = this.planHash(plan);
    const approved = this.engine.approve(this.enginePlan(plan, planHash), approverId, role);
    if (plan.engineState) plan.engineState = approved.state;
    const approval = await this.approvalRepo.save({ planId, approverId, role, approvedAt: new Date(), planHash });
    if (plan.engineState) await this.planRepo.save(plan);
    await this.recordEvent(planId, plan.status, plan.status, 'plan-approved');
    await this.audit?.record({ actor: { id: approverId, roles: [role] }, action: 'hyperv.plan.approved', outcome: 'success', target: { type: 'migration-plan', id: planId }, details: { role } });
    return approval;
  }

  private async requireCurrentApproval(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!this.approvalRepo) return;
    const approval = await this.approvalRepo.findOne({ where: { planId: plan.id }, order: { approvedAt: 'DESC' } });
    if (!approval || approval.planHash !== this.planHash(plan)) {
      throw new ConflictException(`Plan ${plan.id} requires a current administrator approval`);
    }
  }

  private async runValidation(plan: HyperVMigrationPlanEntity, phase: 'pre' | 'post', executionId: string): Promise<void> {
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

  private enginePlan(plan: HyperVMigrationPlanEntity, planHash = this.planHash(plan)) {
    return { id: plan.id, state: (plan.engineState ?? 'awaiting-approval') as PlanState, planHash, approval: null, steps: [], validationEvidence: [] };
  }

  private planHash(plan: HyperVMigrationPlanEntity): string {
    return hashPlan({ id: plan.id, migrationProjectId: plan.migrationProjectId, sourceHostId: plan.sourceHostId, targetHostId: plan.targetHostId, vmIds: plan.vmIds, method: plan.method, transferPath: plan.transferPath, inventorySnapshotFingerprint: this.snapshot(plan)?.fingerprint ?? null, storageMapping: plan.storageMapping, networkMapping: plan.networkMapping });
  }

  private snapshot(plan: HyperVMigrationPlanEntity): HyperVInventorySnapshot | null {
    return plan.inventorySnapshot as HyperVInventorySnapshot | null;
  }

  private assertExecutableInventorySnapshot(plan: HyperVMigrationPlanEntity): void {
    const snapshot = this.snapshot(plan);
    if (!isInventorySnapshotValid(snapshot) || !isInventorySnapshotFresh(snapshot)) {
      throw new ConflictException(`Plan ${plan.id} requires a complete, valid and fresh inventory snapshot`);
    }
  }

  private async recordEvent(planId: string, fromState: string | null, toState: string, eventType: string): Promise<void> {
    if (!this.eventRepo) return;
    await this.eventRepo.save({ planId, fromState, toState, eventType, actorId: null, details: {} });
  }

  async pausePlan(planId: string, tenantId?: string): Promise<HyperVMigrationPlanEntity> {
    const plan = await this.findOne(planId, tenantId);
    plan.status = 'paused';
    return this.planRepo.save(plan);
  }

  async rollbackPlan(planId: string, tenantId?: string): Promise<HyperVMigrationPlanEntity> {
    await this.findOne(planId, tenantId);
    throw new ConflictException(
      `Rollback execution is not implemented for Hyper-V plan ${planId}; no VM or plan state was changed`,
    );
  }

  async findAll(migrationProjectId: string, tenantId?: string): Promise<HyperVMigrationPlanEntity[]> {
    return this.planRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string, tenantId?: string): Promise<HyperVMigrationPlanEntity> {
    const plan = await this.planRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!plan) throw new NotFoundException(`Hyper-V migration plan ${id} not found`);
    return plan;
  }

  /**
   * Return persisted execution evidence only. Queue payloads and infrastructure
   * secrets are deliberately excluded; plan ownership is enforced by findOne.
   */
  async getStatus(id: string, tenantId?: string) {
    const plan = await this.findOne(id, tenantId);
    const [steps, events] = await Promise.all([
      this.stepRepo?.find({ where: { planId: id }, order: { ordinal: 'ASC' } }) ?? [],
      this.eventRepo?.find({ where: { planId: id }, order: { createdAt: 'ASC' } }) ?? [],
    ]);
    return {
      id: plan.id,
      status: plan.status,
      engineState: plan.engineState ?? null,
      executionId: plan.executionId ?? null,
      steps: steps.map((step) => ({
        id: step.id,
        ordinal: step.ordinal,
        kind: step.kind,
        status: step.status,
        attempt: step.attempt,
        checkpointAvailable: Boolean(step.checkpoint),
        evidenceAvailable: Boolean(step.evidence),
        error: step.error,
      })),
      events: events.map((event) => ({
        id: event.id,
        fromState: event.fromState,
        toState: event.toState,
        eventType: event.eventType,
        createdAt: event.createdAt,
      })),
    };
  }

  /** Read-only preflight over the latest inventory snapshots; it never executes a migration. */
  async preflightPlan(planId: string, tenantId?: string) {
    const plan = await this.findOne(planId, tenantId);
    const approvedSnapshot = this.snapshot(plan);
    if (!this.inventoryClient) return evaluateHyperVPreflight({ plan, vms: [], inventoryEvidence: { approvedSnapshot, fresh: isInventorySnapshotFresh(approvedSnapshot) } });
    try {
      const [sourceHost, targetHost, ...vms] = await Promise.all([
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.sourceHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
        this.inventoryClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.targetHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
        ...plan.vmIds.map((vmId) => this.inventoryClient!.get<InventoryVmSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(vmId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {})),
      ]);
      const capabilityProbe = this.capabilityProbe
        ? await this.capabilityProbe.probe(plan, sourceHost, targetHost, vms)
        : undefined;
      const currentSnapshot = createHyperVInventorySnapshot({ sourceHost, targetHost, vms });
      return evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms, capabilityProbe, inventoryEvidence: { approvedSnapshot, currentFingerprint: currentSnapshot.fingerprint, fresh: isInventorySnapshotFresh(approvedSnapshot) } });
    } catch {
      return evaluateHyperVPreflight({ plan, vms: [], inventoryEvidence: { approvedSnapshot, fresh: isInventorySnapshotFresh(approvedSnapshot) } });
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
