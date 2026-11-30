// ProWinTech Migration Suite — validation service — business logic
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import type { ValidationStatus } from '@pwt-ms/types';

/** Bull v3 job retention (ADR-004 / M0-05): completed 24 h or last 1000, failed 7 days. `age` is in seconds. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

@Injectable()
export class ValidationService {
  private readonly logger = new Logger(ValidationService.name);

  constructor(
    @InjectRepository(MigrationValidationEntity)
    private readonly validationRepo: Repository<MigrationValidationEntity>,
    @InjectQueue('validation-jobs') private readonly queue: Queue,
  ) {}

  async createValidation(data: Partial<MigrationValidationEntity>): Promise<MigrationValidationEntity> {
    const entity = this.validationRepo.create({ ...data, status: 'pending' });
    return this.validationRepo.save(entity);
  }

  async bulkCreate(
    migrationProjectId: string,
    checks: Array<{ validationType: string; description: string; taskId?: string }>,
  ): Promise<MigrationValidationEntity[]> {
    const entities = checks.map((c) =>
      this.validationRepo.create({ migrationProjectId, ...c, status: 'pending' }),
    );
    return this.validationRepo.save(entities);
  }

  async runValidation(id: string): Promise<{ jobId: string }> {
    const validation = await this.findOne(id);
    validation.status = 'running';
    await this.validationRepo.save(validation);
    const job = await this.queue.add('run-check', { validationId: id }, { attempts: 2, backoff: 3000, ...JOB_RETENTION });
    return { jobId: String(job.id) };
  }

  async runAll(migrationProjectId: string): Promise<{ jobIds: string[] }> {
    const validations = await this.getAll(migrationProjectId);
    const pending = validations.filter((v) => v.status === 'pending');
    const jobs = await Promise.all(
      pending.map((v) => this.queue.add('run-check', { validationId: v.id }, { attempts: 2, backoff: 3000, ...JOB_RETENTION })),
    );
    await this.validationRepo.update(
      pending.map((v) => v.id),
      { status: 'running' },
    );
    return { jobIds: jobs.map((j) => String(j.id)) };
  }

  async updateResult(
    id: string,
    status: ValidationStatus,
    result: string,
    actualValue?: string,
    durationMs?: number,
    evidence?: Record<string, unknown>,
  ): Promise<MigrationValidationEntity> {
    const validation = await this.findOne(id);
    if (status === 'passed' && (!evidence || Object.keys(evidence).length === 0)) {
      throw new BadRequestException('A passed validation requires evidence');
    }
    validation.status = status;
    validation.result = result;
    validation.actualValue = actualValue;
    validation.runAt = new Date();
    validation.durationMs = durationMs;
    validation.evidence = evidence;
    return this.validationRepo.save(validation);
  }

  async getAll(migrationProjectId: string, status?: ValidationStatus): Promise<MigrationValidationEntity[]> {
    const where: Record<string, string> = { migrationProjectId };
    if (status) where['status'] = status;
    return this.validationRepo.find({ where, order: { createdAt: 'ASC' } });
  }

  async findOne(id: string): Promise<MigrationValidationEntity> {
    const v = await this.validationRepo.findOne({ where: { id } });
    if (!v) throw new NotFoundException(`Validation ${id} not found`);
    return v;
  }

  async getSummary(migrationProjectId: string): Promise<{
    total: number; passed: number; failed: number; pending: number; running: number; warning: number; skipped: number;
  }> {
    const all = await this.getAll(migrationProjectId);
    return {
      total: all.length,
      passed: all.filter((v) => v.status === 'passed').length,
      failed: all.filter((v) => v.status === 'failed').length,
      pending: all.filter((v) => v.status === 'pending').length,
      running: all.filter((v) => v.status === 'running').length,
      warning: all.filter((v) => v.status === 'warning').length,
      skipped: all.filter((v) => v.status === 'skipped').length,
    };
  }
}
