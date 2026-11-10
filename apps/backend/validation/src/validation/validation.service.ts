// ProWinTech Migration Suite — validation service — business logic
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import type { ValidationStatus } from '@pwt-ms/types';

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
    const job = await this.queue.add('run-check', { validationId: id }, { attempts: 2, backoff: 3000 });
    return { jobId: String(job.id) };
  }

  async runAll(migrationProjectId: string): Promise<{ jobIds: string[] }> {
    const validations = await this.getAll(migrationProjectId);
    const pending = validations.filter((v) => v.status === 'pending');
    const jobs = await Promise.all(
      pending.map((v) => this.queue.add('run-check', { validationId: v.id }, { attempts: 2, backoff: 3000 })),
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
  ): Promise<MigrationValidationEntity> {
    const validation = await this.findOne(id);
    validation.status = status;
    validation.result = result;
    validation.actualValue = actualValue;
    validation.runAt = new Date();
    validation.durationMs = durationMs;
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
