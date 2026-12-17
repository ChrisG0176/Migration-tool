import { OnQueueFailed, OnQueueStalled, Process, Processor } from '@nestjs/bull';
import { Logger, Optional, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { StandaloneMigrationPlanEntity } from './entities/standalone-migration-plan.entity';
import { MigrationStepEntity } from './entities/migration-step.entity';
import { PlanEventEntity } from './entities/plan-event.entity';

export interface ExecuteStandaloneJobData {
  planId: string;
  executionId: string;
  tenantId?: string;
}

export class StandaloneValidationGateError extends Error {
  constructor(
    message: string,
    readonly validationPhase: 'pre' | 'post',
    readonly failureKind: 'validation' | 'infrastructure' = 'validation',
  ) {
    super(message);
    this.name = 'StandaloneValidationGateError';
  }
}

@Processor('standalone-migration')
export class StandaloneMigrationProcessor implements OnModuleInit {
  private readonly logger = new Logger(StandaloneMigrationProcessor.name);

  constructor(
    @InjectRepository(StandaloneMigrationPlanEntity)
    private readonly planRepo: Repository<StandaloneMigrationPlanEntity>,
    private readonly metrics: MetricsService,
    @Optional() @InjectRepository(MigrationStepEntity)
    private readonly stepRepo?: Repository<MigrationStepEntity>,
    @Optional() private readonly progressClient?: InternalServiceClient,
    @Optional() private readonly validationClient?: InternalServiceClient,
    @Optional() @InjectRepository(PlanEventEntity)
    private readonly eventRepo?: Repository<PlanEventEntity>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await this.recoverStalePlans();
      if (recovered > 0) this.logger.warn(`Recovered ${recovered} stale standalone migration plan(s) after worker startup`);
    } catch (error) {
      this.logger.error(`Could not recover stale standalone migration plans: ${(error as Error)?.name ?? 'error'}`);
    }
  }

  @Process('execute-standalone')
  async handleExecute(job: Job<ExecuteStandaloneJobData>): Promise<void> {
    const startedAt = Date.now();
    const { planId, executionId } = job.data;
    if (!executionId) throw new Error('Migration execution is missing its validation execution id');
    this.logger.log(`Starting migration execution for plan ${planId}`);

    const plan = await this.planRepo.findOne({ where: { id: planId, ...(job.data.tenantId ? { tenantId: job.data.tenantId } : {}) } });
    if (!plan) throw new Error(`Plan ${planId} not found`);

    try {
      if (plan.status === 'completed' && plan.executionId === executionId) {
        this.logger.log(`Ignoring duplicate standalone migration delivery for plan ${planId}, executionId=${executionId}`);
        return;
      }
      const claim = await this.claimStep(planId, executionId);
      if (claim === 'duplicate') {
        this.logger.log(`Ignoring duplicate standalone migration delivery for plan ${planId}, executionId=${executionId}`);
        return;
      }
      await this.publishProgress(plan, 'pre-validation', 'running', 0);
      await job.progress(0);
      await this.stepPreValidate(plan);
      await this.publishProgress(plan, 'pre-validation', 'succeeded', 25);
      await job.progress(25);

      await this.publishProgress(plan, 'snapshot', 'running', 25);
      await this.stepSnapshot(plan);
      await this.publishProgress(plan, 'snapshot', 'succeeded', 50);
      await job.progress(50);

      await this.publishProgress(plan, 'transfer', 'running', 50);
      await this.stepTransfer(plan);
      await this.publishProgress(plan, 'transfer', 'succeeded', 75);
      await job.progress(75);

      await this.publishProgress(plan, 'post-validation', 'running', 75);
      await this.stepPostValidate(plan, executionId);
      await this.publishProgress(plan, 'post-validation', 'succeeded', 100);
      await job.progress(100);

      plan.status = 'completed';
      await this.planRepo.save(plan);
      await this.markStep(planId, 'succeeded', 1, { completed: true }, null, { completed: true, executionId });
      await this.publishProgress(plan, 'migration', 'succeeded', 100);
      this.logger.log(`Migration plan ${planId} completed successfully`);
      this.metrics.observeQueueJob('standalone-migration', 'completed', (Date.now() - startedAt) / 1000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const errorType = err instanceof Error ? err.name : 'unknown';
      const validationError = err instanceof StandaloneValidationGateError ? err : null;
      const safeFailureMessage = validationError ? message : `Migration execution failed; errorType=${errorType}`;
      this.logger.error(`Migration plan ${planId} failed: ${errorType}`);
      plan.status = 'failed';
      if (plan.engineState) plan.engineState = 'failed';
      await this.planRepo.save(plan);
      const isValidationFailure = validationError !== null || message.toLowerCase().includes('validation');
      const failureEvidence = {
        executionId,
        errorType,
        failureCategory: isValidationFailure ? 'validation' : 'migration',
        ...(isValidationFailure ? { validationPhase: validationError?.validationPhase ?? (message.toLowerCase().includes('post-migration') ? 'post' : 'pre') } : {}),
        ...(validationError ? { failureKind: validationError.failureKind } : {}),
      };
      await this.markStep(planId, 'failed', 1, null, safeFailureMessage, failureEvidence);
      if (isValidationFailure) await this.recordEvent(planId, 'in-progress', 'failed', 'validation-failed', failureEvidence);
      await this.publishProgress(plan, 'migration', 'failed', 0, safeFailureMessage);
      this.metrics.observeQueueJob('standalone-migration', 'failed', (Date.now() - startedAt) / 1000, validationError ? 'validation_failed' : errorType);
      throw err;
    }
  }

  private async publishProgress(
    plan: StandaloneMigrationPlanEntity,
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
        planType: 'standalone',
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
    const step = existing ?? this.stepRepo.create({ planId, ordinal, kind: 'execute-standalone', attempt: 0, checkpoint: null, evidence: null, error: null });
    step.status = status;
    if (status === 'running') step.attempt += 1;
    if (checkpoint !== null || status !== 'running' || step.checkpoint === null) step.checkpoint = checkpoint;
    step.evidence = evidence ?? (status === 'succeeded' ? { completed: true } : null);
    step.error = error;
    await this.stepRepo.save(step);
  }

  /** Claims the durable step before validation or any migration operation. */
  private async claimStep(planId: string, executionId: string): Promise<'duplicate' | null> {
    if (!this.stepRepo) return null;
    const existing = await this.stepRepo.findOne({ where: { planId, ordinal: 1 } });
    const persistedExecutionId = existing?.evidence && typeof existing.evidence === 'object'
      ? (existing.evidence as { executionId?: unknown }).executionId
      : undefined;
    if (existing?.status === 'succeeded' && persistedExecutionId === executionId) return 'duplicate';
    if (existing?.status === 'running') {
      if (persistedExecutionId === executionId) return 'duplicate';
      throw new Error(`Standalone migration plan ${planId} is already claimed by another execution`);
    }
    if (existing) {
      const result = await this.stepRepo.update(
        { id: existing.id, status: existing.status },
        { status: 'running', attempt: existing.attempt + 1, evidence: { executionId }, error: null },
      );
      if ((result?.affected ?? 0) !== 1) throw new Error(`Standalone migration plan ${planId} could not be claimed`);
      return null;
    }
    const step = this.stepRepo.create({ planId, ordinal: 1, kind: 'execute-standalone', attempt: 1, checkpoint: null, evidence: { executionId }, error: null, status: 'running' });
    try {
      await this.stepRepo.save(step);
    } catch (error: unknown) {
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === '23505') return 'duplicate';
      throw error;
    }
    return null;
  }

  private async recordEvent(planId: string, fromState: string | null, toState: string, eventType: string, details: Record<string, unknown>): Promise<void> {
    if (!this.eventRepo) return;
    await this.eventRepo.save({ planId, fromState, toState, eventType, actorId: null, details });
  }

  // Covers the case handleExecute's own try/catch cannot: a worker process
  // crash (OOM, container restart) mid-job never reaches that catch block,
  // and with `attempts: 1` (standalone-migration.service.ts) there is no
  // retry to eventually resolve it. Bull's own stalled-job detection still
  // fires this 'failed' event, so without this handler a crash mid-job
  // leaves the plan permanently stuck at status 'in-progress'. Mirrors the
  // same handler already present in HyperVMigrationProcessor.
  @OnQueueFailed()
  async onFailed(job: Job<ExecuteStandaloneJobData>, error: Error): Promise<void> {
    const planId = job.data?.planId;
    this.logger.error(`Standalone migration job ${job.id} failed: ${error?.name || 'unknown'}`);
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
  async onStalled(job: Job<ExecuteStandaloneJobData>): Promise<void> {
    this.logger.warn(`Standalone migration job ${job.id} (planId=${job.data?.planId}) stalled and will be retried by Bull`);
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

  protected async stepPreValidate(plan: StandaloneMigrationPlanEntity): Promise<void> {
    this.logger.debug(`[${plan.id}] Pre-validating: source=${plan.sourceServerId} target=${plan.targetType}`);
    if (!plan.sourceServerId) {
      throw new StandaloneValidationGateError('Pre-validation failed: sourceServerId is required', 'pre');
    }
    if (!plan.targetSpec || !plan.targetSpec.diskGb) {
      throw new StandaloneValidationGateError('Pre-validation failed: targetSpec must include diskGb', 'pre');
    }
    if (plan.storageRequiredGb && plan.targetSpec.diskGb < Number(plan.storageRequiredGb)) {
      throw new StandaloneValidationGateError(
        `Pre-validation failed: target disk (${plan.targetSpec.diskGb} GB) is less than required storage (${plan.storageRequiredGb} GB)`,
        'pre',
      );
    }
  }

  // No snapshot / transfer / post-validation backend (WinRM, SSH, disk
  // streaming) is implemented yet. These steps previously only logged a debug
  // line, so handleExecute marked the plan "completed" without snapshotting or
  // moving anything. They now throw, so the plan ends "failed" with an honest
  // reason (same approach as discovery's scan.processor.ts). Replace each
  // throw with a real implementation; do not reintroduce a no-op.
  protected async stepSnapshot(plan: StandaloneMigrationPlanEntity): Promise<void> {
    throw new Error(
      `Pre-migration snapshot is not implemented; no snapshot was taken of source ${plan.sourceServerId} and no data was migrated (plan ${plan.id}).`,
    );
  }

  protected async stepTransfer(plan: StandaloneMigrationPlanEntity): Promise<void> {
    throw new Error(
      `Workload transfer is not implemented; nothing was transferred from ${plan.sourceServerId} to ${plan.targetType} (plan ${plan.id}).`,
    );
  }

  protected async stepPostValidate(plan: StandaloneMigrationPlanEntity, _executionId?: string): Promise<void> {
    throw new Error(
      `Post-migration validation is not implemented; target ${plan.targetType} was not checked (plan ${plan.id}).`,
    );
  }
}
