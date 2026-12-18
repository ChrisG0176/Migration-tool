import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import type { ValidationStatus } from '@pwt-ms/types';
import { ValidationProbeRegistry } from './probes/validation-probe.registry';

function hasTenant(tenantId?: string): tenantId is string {
  return typeof tenantId === 'string' && tenantId.length > 0;
}

interface RunCheckJobData {
  validationId: string;
  tenantId?: string;
}

@Processor('validation-jobs')
export class ValidationProcessor {
  private readonly logger = new Logger(ValidationProcessor.name);

  constructor(
    @InjectRepository(MigrationValidationEntity)
    private readonly validationRepo: Repository<MigrationValidationEntity>,
    private readonly metrics: MetricsService,
    @Optional() private readonly probes?: ValidationProbeRegistry,
  ) {}

  @Process('run-check')
  async handleRunCheck(job: Job<RunCheckJobData>): Promise<{ validationId: string; status: ValidationStatus }> {
    const { validationId } = job.data;
    const validation = await this.validationRepo.findOne({ where: { id: validationId, ...(hasTenant(job.data.tenantId) ? { tenantId: job.data.tenantId } : {}) } });
    if (!validation) {
      throw new Error(`Validation ${validationId} not found`);
    }
    if (validation.runAt && ['passed', 'failed', 'warning', 'skipped'].includes(validation.status)) {
      return { validationId, status: validation.status };
    }

    const started = Date.now();
    await job.progress(25);

    const probeResult = await this.runProbe(validation);
    const status = probeResult.status === 'passed' && Object.keys(probeResult.evidence).length === 0
      ? 'failed'
      : probeResult.status;
    const durationMs = Date.now() - started;

    validation.status = status;
    validation.result = status === 'failed' && probeResult.status === 'passed'
      ? 'Check failed: probe returned passed without evidence.'
      : probeResult.result;
    validation.evidence = {
      ...probeResult.evidence,
      validationType: validation.validationType,
      observedStatus: status,
      recordedAt: new Date().toISOString(),
    };
    validation.actualValue = probeResult.actualValue;
    validation.runAt = new Date();
    validation.durationMs = durationMs;
    await this.validationRepo.save(validation);

    await job.progress(100);
    this.logger.log(`Validation ${validationId} completed with status=${status}`);
    this.metrics.observeQueueJob(
      'validation-jobs',
      status === 'failed' ? 'failed' : 'completed',
      durationMs / 1000,
      status === 'failed' ? 'check_failed' : undefined,
    );
    return { validationId, status };
  }

  private async runProbe(validation: MigrationValidationEntity): Promise<Awaited<ReturnType<ValidationProbeRegistry['run']>>> {
    if (!validation.description?.trim()) {
      return { status: 'failed', result: `Check failed: ${validation.description}`, evidence: { reason: 'empty-description' } };
    }
    try {
      return await (this.probes?.run(validation) ?? new ValidationProbeRegistry().run(validation));
    } catch (error: unknown) {
      // Keep infrastructure failures distinct without persisting remote error text or secrets.
      return {
        status: 'skipped',
        result: 'Validation probe infrastructure failed; result is unknown',
        evidence: { reason: 'probe-infrastructure-error', errorType: error instanceof Error ? error.name : 'unknown' },
      };
    }
  }

  @OnQueueFailed()
  async onFailed(job: Job<RunCheckJobData>, error: Error): Promise<void> {
    const validationId = job.data?.validationId;
    const errorType = error?.name || 'unknown';
    this.logger.error(`Validation job ${job.id} failed: ${errorType}`);
    this.metrics.observeQueueJob('validation-jobs', 'failed', 0, error.name || 'unknown');

    if (!validationId) return;

    const validation = await this.validationRepo.findOne({ where: { id: validationId, ...(hasTenant(job.data.tenantId) ? { tenantId: job.data.tenantId } : {}) } });
    if (validation?.status !== 'running') return;

    validation.status = 'failed';
    validation.result = 'Validation worker failed; result is unknown';
    validation.evidence = {
      ...(validation.evidence ?? {}),
      reason: 'worker-failure',
      errorType,
      observedStatus: 'failed',
      recordedAt: new Date().toISOString(),
    };
    validation.runAt = new Date();
    await this.validationRepo.save(validation);
  }

  @OnQueueStalled()
  onStalled(job: Job<RunCheckJobData>): void {
    this.logger.warn(`Validation job ${job.id} (validationId=${job.data?.validationId}) stalled and will be retried by Bull`);
  }

}
