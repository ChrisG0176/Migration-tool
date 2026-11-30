import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import type { ValidationStatus } from '@pwt-ms/types';

interface RunCheckJobData {
  validationId: string;
}

@Processor('validation-jobs')
export class ValidationProcessor {
  private readonly logger = new Logger(ValidationProcessor.name);

  constructor(
    @InjectRepository(MigrationValidationEntity)
    private readonly validationRepo: Repository<MigrationValidationEntity>,
    private readonly metrics: MetricsService,
  ) {}

  @Process('run-check')
  async handleRunCheck(job: Job<RunCheckJobData>): Promise<{ validationId: string; status: ValidationStatus }> {
    const { validationId } = job.data;
    const validation = await this.validationRepo.findOne({ where: { id: validationId } });
    if (!validation) {
      throw new Error(`Validation ${validationId} not found`);
    }

    const started = Date.now();
    await job.progress(25);

    const status = await this.executeCheck(validation);
    const durationMs = Date.now() - started;

    validation.status = status;
    validation.result = this.describeResult(validation, status);
    validation.evidence = {
      probeImplemented: false,
      validationType: validation.validationType,
      observedStatus: status,
      recordedAt: new Date().toISOString(),
    };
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

  @OnQueueFailed()
  async onFailed(job: Job<RunCheckJobData>, error: Error): Promise<void> {
    const validationId = job.data?.validationId;
    this.logger.error(`Validation job ${job.id} failed: ${error.message}`);
    this.metrics.observeQueueJob('validation-jobs', 'failed', 0, error.name || 'unknown');

    if (!validationId) return;

    const validation = await this.validationRepo.findOne({ where: { id: validationId } });
    if (!validation || validation.status !== 'running') return;

    validation.status = 'failed';
    validation.result = error.message;
    validation.runAt = new Date();
    await this.validationRepo.save(validation);
  }

  @OnQueueStalled()
  onStalled(job: Job<RunCheckJobData>): void {
    this.logger.warn(`Validation job ${job.id} (validationId=${job.data?.validationId}) stalled and will be retried by Bull`);
  }

  private async executeCheck(validation: MigrationValidationEntity): Promise<ValidationStatus> {
    if (!validation.description?.trim()) {
      return 'failed';
    }

    // No real probe (ping, DNS lookup, service health, storage, Hyper-V state)
    // is implemented for any validation type yet. This previously returned
    // 'passed' for every type without probing anything, so the UI showed green
    // checks for validations that never ran. Until a probe exists for a type,
    // report it honestly as 'skipped' (not performed) — never 'passed'.
    return 'skipped';
  }

  private describeResult(validation: MigrationValidationEntity, status: ValidationStatus): string {
    switch (status) {
      case 'passed':
        return `Check passed: ${validation.description}`;
      case 'skipped':
        return `Not performed: no automated probe is implemented for validation type '${validation.validationType}'. Verify manually.`;
      default:
        return `Check failed: ${validation.description}`;
    }
  }
}
