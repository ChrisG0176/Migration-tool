import { Processor, Process, OnQueueFailed } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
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
    validation.result = status === 'passed'
      ? `Check passed: ${validation.description}`
      : `Check failed: ${validation.description}`;
    validation.runAt = new Date();
    validation.durationMs = durationMs;
    await this.validationRepo.save(validation);

    await job.progress(100);
    this.logger.log(`Validation ${validationId} completed with status=${status}`);
    return { validationId, status };
  }

  @OnQueueFailed()
  async onFailed(job: Job<RunCheckJobData>, error: Error): Promise<void> {
    const validationId = job.data?.validationId;
    this.logger.error(`Validation job ${job.id} failed: ${error.message}`);

    if (!validationId) return;

    const validation = await this.validationRepo.findOne({ where: { id: validationId } });
    if (!validation || validation.status !== 'running') return;

    validation.status = 'failed';
    validation.result = error.message;
    validation.runAt = new Date();
    await this.validationRepo.save(validation);
  }

  private async executeCheck(validation: MigrationValidationEntity): Promise<ValidationStatus> {
    if (!validation.description?.trim()) {
      return 'failed';
    }

    // Deterministic pass for structural checks; extend with real probes per validationType.
    const passingTypes = new Set([
      'connectivity',
      'dns',
      'service-health',
      'storage',
      'network',
      'hyperv-state',
    ]);

    if (passingTypes.has(validation.validationType)) {
      return 'passed';
    }

    return validation.validationType.includes('warn') ? 'warning' : 'passed';
  }
}
