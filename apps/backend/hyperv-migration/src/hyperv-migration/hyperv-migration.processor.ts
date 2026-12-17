import { OnQueueFailed, OnQueueStalled, Process, Processor } from '@nestjs/bull';
import { Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { MigrationEngine, type PlanState } from '@pwt-ms/migration-engine';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { HyperVMigrationPlanEntity } from './entities/hyperv-migration-plan.entity';
import { MigrationStepEntity } from './entities/migration-step.entity';
import { PlanEventEntity } from './entities/plan-event.entity';
import { evaluateHyperVPreflight, type InventoryHostSnapshot, type InventoryVmSnapshot } from './hyperv-migration.preflight';
import { HyperVExportImportExecutor } from './hyperv-export-import.executor';
import type { ExportImportCheckpoint, ExportImportExecutionResult } from './hyperv-export-import.strategy';
import { WinRmHyperVCapabilityProbe } from './hyperv-capability-probe';
import { createHyperVInventorySnapshot, isInventorySnapshotFresh, isInventorySnapshotValid, type HyperVInventorySnapshot } from './hyperv-inventory-snapshot';

export interface ExecutePlanJobData {
  planId: string;
  executionId: string;
  tenantId?: string;
}

export class HyperVValidationGateError extends Error {
  constructor(
    message: string,
    readonly validationPhase: 'pre' | 'post',
    readonly failureKind: 'validation' | 'infrastructure' = 'validation',
  ) {
    super(message);
    this.name = 'HyperVValidationGateError';
  }
}

@Processor('hyperv-migration')
export class HyperVMigrationProcessor implements OnModuleInit {
  private readonly logger = new Logger(HyperVMigrationProcessor.name);
  private readonly engine = new MigrationEngine();

  constructor(
    @InjectRepository(HyperVMigrationPlanEntity)
    private readonly planRepo: Repository<HyperVMigrationPlanEntity>,
    private readonly metrics: MetricsService,
    @Optional() @InjectRepository(MigrationStepEntity)
    private readonly stepRepo?: Repository<MigrationStepEntity>,
    @Optional() private readonly progressClient?: InternalServiceClient,
    @Optional() private readonly executionAdapter?: HyperVExportImportExecutor,
    @Optional() private readonly capabilityProbe?: WinRmHyperVCapabilityProbe,
    @Optional() private readonly validationClient?: InternalServiceClient,
    @Optional() @InjectRepository(PlanEventEntity)
    private readonly eventRepo?: Repository<PlanEventEntity>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await this.recoverStalePlans();
      if (recovered > 0) this.logger.warn(`Recovered ${recovered} stale Hyper-V migration plan(s) after worker startup`);
    } catch (error) {
      this.logger.error(`Could not recover stale Hyper-V migration plans: ${(error as Error)?.name ?? 'error'}`);
    }
  }

  @Process('execute-plan')
  async handleExecute(job: Job<ExecutePlanJobData>): Promise<void> {
    const startedAt = Date.now();
    const { planId, executionId } = job.data;
    if (!executionId) throw new Error('Migration execution is missing its validation execution id');
    const plan = await this.planRepo.findOne({ where: { id: planId, ...(job.data.tenantId ? { tenantId: job.data.tenantId } : {}) } });
    if (!plan) throw new Error(`Hyper-V migration plan ${planId} not found`);

    try {
      if (plan.status === 'completed' && plan.executionId === executionId) {
        this.logger.log(`Ignoring duplicate Hyper-V migration delivery for plan ${planId}, executionId=${executionId}`);
        return;
      }
      const claim = await this.claimStep(planId, executionId);
      if (claim === 'duplicate') {
        this.logger.log(`Ignoring duplicate Hyper-V migration delivery for plan ${planId}, executionId=${executionId}`);
        return;
      }
      const checkpoint = claim;
      await this.publishProgress(plan, 'pre-validation', 'running', 0);
      await job.progress(0);
      await this.stepPreValidate(plan);
      await this.stepImmediatePreflight(plan);
      await this.publishProgress(plan, 'pre-validation', 'succeeded', 25);
      await job.progress(25);

      await this.publishProgress(plan, 'migration', 'running', 25);
      const execution = await this.stepExecuteMigration(plan, checkpoint);
      await this.publishProgress(plan, 'migration', 'succeeded', 75);
      await job.progress(75);

      if (plan.engineState) plan.engineState = this.engineTransition(plan, 'validating');
      await this.publishProgress(plan, 'post-validation', 'running', 75);
      const postValidation = await this.stepPostValidate(plan, executionId);
      await this.publishProgress(plan, 'post-validation', 'succeeded', 100);
      await job.progress(100);

      plan.status = 'completed';
      if (plan.engineState) plan.engineState = this.engineTransition(plan, 'completed', [{
        id: `post-validation:${executionId}`,
        probe: 'plan-post-validation',
        result: 'pass',
        observedAt: new Date(),
        details: { executionId, status: postValidation.status },
      }]);
      await this.planRepo.save(plan);
      await this.markStep(planId, 'succeeded', 1, execution?.checkpoint ? { ...execution.checkpoint, completed: true } : { completed: true }, null, {
        ...(execution?.evidence ?? {}),
        executionId,
        inventorySnapshotFingerprint: (plan.inventorySnapshot as HyperVInventorySnapshot | null)?.fingerprint ?? null,
      });
      await this.publishProgress(plan, 'migration', 'succeeded', 100);
      this.logger.log(`Hyper-V migration plan ${planId} completed`);
      this.metrics.observeQueueJob('hyperv-migration', 'completed', (Date.now() - startedAt) / 1000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const errorType = err instanceof Error ? err.name : 'unknown';
      const validationError = err instanceof HyperVValidationGateError ? err : null;
      const safeFailureMessage = validationError ? message : `Migration execution failed; errorType=${errorType}`;
      this.logger.error(`Hyper-V migration plan ${planId} failed: ${errorType}`);
      plan.status = 'failed';
      if (plan.engineState) plan.engineState = 'failed';
      await this.planRepo.save(plan);
      const checkpointOnFailure = err && typeof err === 'object' && 'checkpoint' in err ? (err as { checkpoint?: ExportImportCheckpoint | null }).checkpoint ?? null : null;
      const isValidationFailure = validationError !== null || message.toLowerCase().includes('validation');
      const failureEvidence = {
        executionId,
        errorType,
        failureCategory: isValidationFailure ? 'validation' : 'migration',
        ...(isValidationFailure ? { validationPhase: validationError?.validationPhase ?? (message.toLowerCase().includes('post-migration') ? 'post' : 'pre') } : {}),
        ...(validationError ? { failureKind: validationError.failureKind } : {}),
        inventorySnapshotFingerprint: (plan.inventorySnapshot as HyperVInventorySnapshot | null)?.fingerprint ?? null,
      };
      await this.markStep(planId, 'failed', 1, checkpointOnFailure as Record<string, unknown> | null, safeFailureMessage, {
        ...failureEvidence,
      });
      if (isValidationFailure) await this.recordEvent(planId, 'in-progress', 'failed', 'validation-failed', failureEvidence);
      await this.publishProgress(plan, 'migration', 'failed', 0, safeFailureMessage);
      this.metrics.observeQueueJob('hyperv-migration', 'failed', (Date.now() - startedAt) / 1000, validationError ? 'validation_failed' : errorType);
      throw err;
    }
  }

  private async recordEvent(planId: string, fromState: string | null, toState: string, eventType: string, details: Record<string, unknown>): Promise<void> {
    if (!this.eventRepo) return;
    await this.eventRepo.save({ planId, fromState, toState, eventType, actorId: null, details });
  }

  private engineTransition(
    plan: HyperVMigrationPlanEntity,
    state: 'validating' | 'completed',
    validationEvidence: Array<{ id: string; probe: string; result: 'pass'; observedAt: Date; details: Record<string, unknown> }> = [],
  ): PlanState {
    return this.engine.transition({
      id: plan.id,
      state: plan.engineState as PlanState,
      planHash: 'worker-execution',
      approval: null,
      steps: [],
      validationEvidence,
    }, state).state;
  }

  private async publishProgress(
    plan: HyperVMigrationPlanEntity,
    step: string,
    status: 'running' | 'succeeded' | 'failed',
    progress: number,
    error?: string,
  ): Promise<void> {
    if (!this.progressClient) return;
    try {
      await this.progressClient.post('gateway', '/gateway/internal/migration-progress', {
        projectId: plan.migrationProjectId,
        planId: plan.id,
        planType: 'hyperv',
        step,
        status,
        progress,
        ...(error ? { error } : {}),
      });
    } catch (publishError: unknown) {
      this.logger.warn(`Unable to publish migration progress for ${plan.id}: ${publishError instanceof Error ? publishError.message : String(publishError)}`);
    }
  }

  private async markStep(planId: string, status: string, ordinal: number, checkpoint: Record<string, unknown> | null, error: string | null, evidence: Record<string, unknown> | null = null): Promise<void> {
    if (!this.stepRepo) return;
    const existing = await this.stepRepo.findOne({ where: { planId, ordinal } });
    const step = existing ?? this.stepRepo.create({ planId, ordinal, kind: 'execute-plan', attempt: 0, checkpoint: null, evidence: null, error: null });
    step.status = status;
    if (status === 'running') step.attempt += 1;
    if (checkpoint !== null || status !== 'running' || step.checkpoint === null) step.checkpoint = checkpoint;
    if (evidence !== null) step.evidence = evidence;
    else if (status === 'succeeded') step.evidence = { completed: true };
    step.error = error;
    await this.stepRepo.save(step);
  }

  /**
   * Claims the durable execution step before any validation or host operation.
   * A unique (planId, ordinal) constraint makes a first-claim race fail closed;
   * conditional updates prevent two workers from claiming an existing step.
   */
  private async claimStep(planId: string, executionId: string): Promise<ExportImportCheckpoint | 'duplicate' | null> {
    if (!this.stepRepo) return null;
    const existing = await this.stepRepo.findOne({ where: { planId, ordinal: 1 } });
    const persistedExecutionId = existing?.evidence && typeof existing.evidence === 'object'
      ? (existing.evidence as { executionId?: unknown }).executionId
      : undefined;
    if (existing?.status === 'succeeded' && persistedExecutionId === executionId) return 'duplicate';
    if (existing?.status === 'running') {
      if (persistedExecutionId === executionId) return 'duplicate';
      throw new Error(`Hyper-V migration plan ${planId} is already claimed by another execution`);
    }
    const checkpoint = (existing?.checkpoint as ExportImportCheckpoint | null | undefined) ?? null;
    if (existing) {
      const result = await this.stepRepo.update(
        { id: existing.id, status: existing.status },
        { status: 'running', attempt: existing.attempt + 1, evidence: { executionId }, error: null },
      );
      if ((result?.affected ?? 0) !== 1) throw new Error(`Hyper-V migration plan ${planId} could not be claimed`);
      return checkpoint;
    }
    const step = this.stepRepo.create({ planId, ordinal: 1, kind: 'execute-plan', attempt: 1, checkpoint: null, evidence: { executionId }, error: null, status: 'running' });
    try {
      await this.stepRepo.save(step);
    } catch (error: unknown) {
      // Another worker may have won the unique first-claim race. Treat only
      // that known constraint collision as duplicate delivery; all other DB
      // failures must still fail the job normally.
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === '23505') return 'duplicate';
      throw error;
    }
    return null;
  }

  private async currentCheckpoint(planId: string): Promise<ExportImportCheckpoint | null> {
    const step = await this.stepRepo?.findOne({ where: { planId, ordinal: 1 } });
    return (step?.checkpoint as ExportImportCheckpoint | null | undefined) ?? null;
  }

  @OnQueueFailed()
  async onFailed(job: Job<ExecutePlanJobData>, error: Error): Promise<void> {
    const planId = job.data?.planId;
    this.logger.error(`Hyper-V migration job ${job.id} failed: ${error?.name || 'unknown'}`);
    if (!planId) return;

    const plan = await this.planRepo.findOne({ where: { id: planId, ...(job.data.tenantId ? { tenantId: job.data.tenantId } : {}) } });
    if (!plan || plan.status !== 'in-progress') return;

    plan.status = 'failed';
    if (plan.engineState) plan.engineState = 'failed';
    await this.planRepo.save(plan);
    if (this.stepRepo) {
      const step = await this.stepRepo.findOne({ where: { planId, ordinal: 1 } });
      if (step?.status === 'running') {
        step.status = 'failed';
        step.error = 'Worker failed after exhausting queue attempts; checkpoint is available for an explicit resume';
        await this.stepRepo.save(step);
      }
    }
  }

  @OnQueueStalled()
  async onStalled(job: Job<ExecutePlanJobData>): Promise<void> {
    this.logger.warn(`Hyper-V migration job ${job.id} (planId=${job.data?.planId}) stalled and will be retried by Bull`);
    await this.recoverStalledJob(job.data?.planId, job.data?.tenantId);
  }

  private async recoverStalledJob(planId?: string, tenantId?: string): Promise<void> {
    if (!planId) return;
    const plan = await this.planRepo.findOne({ where: { id: planId, ...(tenantId ? { tenantId } : {}) } });
    if (!plan || plan.status !== 'in-progress') return;
    plan.status = 'failed';
    await this.planRepo.save(plan);
    if (!this.stepRepo) return;
    const step = await this.stepRepo.findOne({ where: { planId, ordinal: 1 } });
    if (!step || step.status !== 'running') return;
    step.status = 'failed';
    step.error = 'Worker stalled or was lost; checkpoint is available for an explicit resume';
    await this.stepRepo.save(step);
  }

  private async recoverStalePlans(graceMs = 5 * 60 * 1000): Promise<number> {
    if (!this.stepRepo) return 0;
    const cutoff = Date.now() - Math.max(0, graceMs);
    const plans = await this.planRepo.find({ where: { status: 'in-progress' } });
    let recovered = 0;
    for (const plan of plans) {
      if (!(plan.updatedAt instanceof Date) || plan.updatedAt.getTime() > cutoff) continue;
      const step = await this.stepRepo.findOne({ where: { planId: plan.id, ordinal: 1 } });
      if (!step || step.status !== 'running') continue;
      const result = await this.stepRepo.update(
        { id: step.id, status: 'running' },
        { status: 'failed', error: 'Worker crashed or was restarted; checkpoint is available for an explicit resume' },
      );
      if ((result.affected ?? 0) === 0) continue;
      plan.status = 'failed';
      if (plan.engineState) plan.engineState = 'failed';
      await this.planRepo.save(plan);
      recovered++;
    }
    return recovered;
  }

  private async stepPreValidate(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!plan.vmIds?.length) {
      throw new HyperVValidationGateError('Pre-validation failed: at least one VM must be selected', 'pre');
    }
    if (!plan.sourceHostId || !plan.targetHostId) {
      throw new HyperVValidationGateError('Pre-validation failed: source and target hosts are required', 'pre');
    }
    const snapshot = plan.inventorySnapshot as HyperVInventorySnapshot | null;
    if (!isInventorySnapshotValid(snapshot) || !isInventorySnapshotFresh(snapshot)) {
      throw new HyperVValidationGateError('Pre-validation failed: a complete and fresh inventory snapshot is required', 'pre');
    }
    this.logger.debug(`[${plan.id}] Pre-validation passed for ${plan.vmIds.length} VM(s)`);
  }

  private async stepImmediatePreflight(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!this.progressClient) return;
    try {
      const [sourceHost, targetHost, ...vms] = await Promise.all([
        this.progressClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.sourceHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
        this.progressClient.get<InventoryHostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.targetHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
        ...plan.vmIds.map((id) => this.progressClient!.get<InventoryVmSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(id)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {})),
      ]);
      const capabilityProbe = this.capabilityProbe
        ? await this.capabilityProbe.probe(plan, sourceHost, targetHost, vms)
        : undefined;
      const currentSnapshot = createHyperVInventorySnapshot({ sourceHost, targetHost, vms });
      const report = evaluateHyperVPreflight({
        plan,
        sourceHost,
        targetHost,
        vms,
        capabilityProbe,
        inventoryEvidence: {
          approvedSnapshot: plan.inventorySnapshot as HyperVInventorySnapshot | null,
          currentFingerprint: currentSnapshot.fingerprint,
          fresh: isInventorySnapshotFresh(plan.inventorySnapshot as HyperVInventorySnapshot | null),
        },
      });
      if (!report.strategy.eligible) throw new Error(`Immediate Hyper-V preflight blocked execution: ${report.strategy.blockingCheckIds.join(', ') || 'unknown evidence'}`);
    } catch (error: unknown) {
      if (error instanceof Error && error.message.startsWith('Immediate Hyper-V preflight blocked')) throw error;
      throw new Error('Immediate Hyper-V preflight could not establish source and destination capability evidence');
    }
  }

  // Only the explicitly scoped export/import strategy is executable. Every
  // other method remains fail-closed until its own adapter and safety gates
  // are implemented.
  private async stepExecuteMigration(plan: HyperVMigrationPlanEntity, checkpoint: ExportImportCheckpoint | null): Promise<ExportImportExecutionResult | null> {
    if (plan.method !== 'export-import') {
      throw new Error(`Hyper-V '${plan.method}' migration execution is not implemented; no VMs were migrated (plan ${plan.id}).`);
    }
    if (!this.executionAdapter) throw new Error('Hyper-V export/import execution adapter is not configured');
    return this.executionAdapter.execute(plan, checkpoint);
  }

  private async stepPostValidate(plan: HyperVMigrationPlanEntity, executionId: string): Promise<{ status: 'passed' }> {
    if (plan.method !== 'export-import') throw new Error(`Hyper-V post-migration validation is not implemented for '${plan.method}'.`);
    if (!this.executionAdapter) throw new Error('Hyper-V export/import execution adapter is not configured');
    await this.executionAdapter.validate(plan);
    if (!this.validationClient) throw new HyperVValidationGateError('post-migration validation infrastructure is unavailable', 'post', 'infrastructure');
    let result: { status: 'passed' | 'failed' | 'unknown'; failureKind?: 'validation' | 'infrastructure' };
    try {
      result = await this.validationClient.post('validation', `/internal/validation/plans/${encodeURIComponent(plan.id)}/run`, {
        migrationProjectId: plan.migrationProjectId,
        executionId,
        validationPhase: 'post',
        tenantId: plan.tenantId ?? undefined,
      });
    } catch {
      throw new HyperVValidationGateError('post-migration validation infrastructure error', 'post', 'infrastructure');
    }
    if (result.status !== 'passed') throw new HyperVValidationGateError(`post-migration validation ${result.failureKind ?? 'validation'} failure`, 'post', result.failureKind ?? 'validation');
    return { status: 'passed' };
  }
}
