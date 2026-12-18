// ProWinTech Migration Suite — validation service — business logic
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import { ValidationAcceptanceEntity } from './entities/validation-acceptance.entity';
import { ValidationExecutionEvidenceEntity } from './entities/validation-execution-evidence.entity';
import type { ValidationStatus } from '@pwt-ms/types';
import type { JwtPayload } from '@pwt-ms/auth-guard';
import { AuditService } from '@pwt-ms/audit';
import { ValidationProbeRegistry } from './probes/validation-probe.registry';

export interface ValidationRunCheck {
  validationId: string;
  status: ValidationStatus;
  result?: string;
  evidence: Record<string, unknown>;
  reused: boolean;
  failureKind?: 'validation' | 'infrastructure';
}

export interface ValidationRunResult {
  status: 'passed' | 'failed' | 'unknown';
  failureKind?: 'validation' | 'infrastructure';
  migrationProjectId: string;
  migrationPlanId: string;
  executionId: string;
  validationPhase: 'pre' | 'post';
  checks: ValidationRunCheck[];
}

/** Bull v3 job retention (ADR-004 / M0-05): completed 24 h or last 1000, failed 7 days. `age` is in seconds. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

function isUniqueConstraintViolation(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'code' in error
    && (error as { code?: unknown }).code === '23505';
}

function hasTenant(tenantId?: string): tenantId is string {
  return typeof tenantId === 'string' && tenantId.length > 0;
}

@Injectable()
export class ValidationService {
  private readonly logger = new Logger(ValidationService.name);
  private readonly inFlightRuns = new Map<string, Promise<ValidationRunCheck>>();

  constructor(
    @InjectRepository(MigrationValidationEntity)
    private readonly validationRepo: Repository<MigrationValidationEntity>,
    @InjectRepository(ValidationAcceptanceEntity)
    private readonly acceptanceRepo: Repository<ValidationAcceptanceEntity>,
    @InjectQueue('validation-jobs') private readonly queue: Queue,
    @Optional() @InjectRepository(ValidationExecutionEvidenceEntity)
    private readonly executionEvidenceRepo?: Repository<ValidationExecutionEvidenceEntity>,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly probes?: ValidationProbeRegistry,
  ) {}

  async runPlanSuite(
    migrationProjectId: string,
    migrationPlanId: string,
    validationPhase: 'pre' | 'post',
    executionId: string,
    tenantId?: string,
  ): Promise<ValidationRunResult> {
    const base = { migrationProjectId, migrationPlanId, executionId, validationPhase };
    if (!this.executionEvidenceRepo) {
      return { ...base, status: 'unknown', failureKind: 'infrastructure', checks: [] };
    }
    const validations = await this.getAll(migrationProjectId, undefined, migrationPlanId, validationPhase, tenantId);
    if (validations.length === 0) {
      return { ...base, status: 'failed', failureKind: 'validation', checks: [] };
    }

    const checks = await Promise.all(validations.map(async (validation): Promise<ValidationRunCheck> => {
      const idempotencyKey = `${executionId}:${validationPhase}:${validation.id}`;
      const existing = await this.executionEvidenceRepo!.findOne({ where: { executionId, validationId: validation.id, validationPhase } });
      if (existing) return {
        validationId: validation.id,
        status: existing.status,
        result: existing.result,
        evidence: existing.evidence,
        reused: true,
        ...(existing.evidence?.reason === 'probe-infrastructure-error' ? { failureKind: 'infrastructure' as const } : {}),
      };

      const inFlight = this.inFlightRuns.get(idempotencyKey);
      if (inFlight) return { ...(await inFlight), reused: true };

      const run = this.runCheck(migrationProjectId, migrationPlanId, validationPhase, executionId, validation, tenantId);
      this.inFlightRuns.set(idempotencyKey, run);
      try {
        return await run;
      } finally {
        this.inFlightRuns.delete(idempotencyKey);
      }
    }));
    const status = checks.every((check) => check.status === 'passed') ? 'passed' : checks.some((check) => check.status === 'failed') ? 'failed' : 'unknown';
    const infrastructureFailure = checks.some((check) => check.failureKind === 'infrastructure');
    return { ...base, status, ...(infrastructureFailure ? { failureKind: 'infrastructure' as const } : status !== 'passed' ? { failureKind: 'validation' as const } : {}), checks };
  }

  private async runCheck(
    migrationProjectId: string,
    migrationPlanId: string,
    validationPhase: 'pre' | 'post',
    executionId: string,
    validation: MigrationValidationEntity,
    tenantId?: string,
  ): Promise<ValidationRunCheck> {
      let failureKind: 'validation' | 'infrastructure' = 'validation';
      let probeResult: Awaited<ReturnType<ValidationProbeRegistry['run']>>;
      try {
        probeResult = await (this.probes?.run(validation) ?? new ValidationProbeRegistry().run(validation));
      } catch (error: unknown) {
        failureKind = 'infrastructure';
        const errorType = error instanceof Error ? error.name : 'unknown';
        probeResult = {
          status: 'skipped',
          result: 'Validation probe infrastructure failed; result is unknown',
          evidence: { reason: 'probe-infrastructure-error', errorType },
        };
      }
      const status = probeResult.status === 'passed' && Object.keys(probeResult.evidence).length === 0 ? 'failed' : probeResult.status;
      const evidence = { ...probeResult.evidence, validationType: validation.validationType, migrationPlanId, executionId, validationPhase, observedStatus: status, recordedAt: new Date().toISOString() };
      validation.status = status;
      validation.result = probeResult.result;
      validation.actualValue = probeResult.actualValue;
      validation.evidence = evidence;
      validation.executionId = executionId;
      validation.runAt = new Date();
      const executionEvidence = this.executionEvidenceRepo!.create({ migrationProjectId, tenantId: tenantId ?? null, migrationPlanId, executionId, validationId: validation.id, validationPhase, status, result: probeResult.result, evidence });
      try {
        await this.executionEvidenceRepo!.save(executionEvidence);
      } catch (error: unknown) {
        // A second worker may have persisted the same evidence after both
        // workers observed no row. Reuse the winner's immutable evidence;
        // unrelated database errors must still fail the validation run.
        if (!isUniqueConstraintViolation(error)) throw error;
        const winner = await this.executionEvidenceRepo!.findOne({ where: { executionId, validationId: validation.id, validationPhase } });
        if (!winner) throw error;
        return {
          validationId: validation.id,
          status: winner.status,
          result: winner.result,
          evidence: winner.evidence,
          reused: true,
          ...(winner.evidence?.reason === 'probe-infrastructure-error' ? { failureKind: 'infrastructure' as const } : winner.status !== 'passed' ? { failureKind: 'validation' as const } : {}),
        };
      }
      // The evidence row is the idempotency boundary. Only update the
      // convenience validation projection after this worker owns the row.
      await this.validationRepo.save(validation);
      return { validationId: validation.id, status, result: probeResult.result, evidence, reused: false, ...(status !== 'passed' ? { failureKind } : {}) };
  }

  async createValidation(data: Partial<MigrationValidationEntity>, tenantId?: string): Promise<MigrationValidationEntity> {
    const entity = this.validationRepo.create({ ...data, tenantId: tenantId ?? null, status: 'pending' });
    return this.validationRepo.save(entity);
  }

  async bulkCreate(
    migrationProjectId: string,
    checks: Array<{ validationType: string; description: string; taskId?: string }>,
    binding: { migrationPlanId?: string; validationPhase?: 'pre' | 'post' } = {},
    tenantId?: string,
  ): Promise<MigrationValidationEntity[]> {
    const entities = checks.map((c) =>
      this.validationRepo.create({ migrationProjectId, tenantId: tenantId ?? null, ...binding, ...c, status: 'pending' }),
    );
    return this.validationRepo.save(entities);
  }

  async runValidation(id: string, tenantId?: string): Promise<{ jobId: string }> {
    const validation = await this.findOne(id, tenantId);
    validation.status = 'running';
    await this.validationRepo.save(validation);
    const job = await this.queue.add('run-check', { validationId: id, ...(hasTenant(tenantId) ? { tenantId } : {}) }, { jobId: `validation:${id}`, attempts: 2, backoff: 3000, ...JOB_RETENTION });
    await this.audit?.record({ actor: { id: 'system:validation' }, action: 'validation.run-requested', outcome: 'success', target: { type: 'validation', id }, details: { migrationProjectId: validation.migrationProjectId } });
    return { jobId: String(job.id) };
  }

  async runAll(migrationProjectId: string, migrationPlanId?: string, validationPhase?: 'pre' | 'post', tenantId?: string): Promise<{ jobIds: string[] }> {
    const validations = await this.getAll(migrationProjectId, undefined, migrationPlanId, validationPhase, tenantId);
    const pending = validations.filter((v) => v.status === 'pending');
    const jobs = await Promise.all(
      pending.map((v) => this.queue.add('run-check', { validationId: v.id, ...(hasTenant(tenantId) ? { tenantId } : {}) }, { jobId: `validation:${v.id}`, attempts: 2, backoff: 3000, ...JOB_RETENTION })),
    );
    await this.validationRepo.update(
      pending.map((v) => v.id),
      { status: 'running' },
    );
    await this.audit?.record({ actor: { id: 'system:validation' }, action: 'validation.suite-run-requested', outcome: 'success', target: { type: 'migration-project', id: migrationProjectId }, details: { validationCount: pending.length } });
    return { jobIds: jobs.map((j) => String(j.id)) };
  }

  async updateResult(
    id: string,
    status: ValidationStatus,
    result: string,
    actualValue?: string,
    durationMs?: number,
    evidence?: Record<string, unknown>,
    tenantId?: string,
  ): Promise<MigrationValidationEntity> {
    const validation = await this.findOne(id, tenantId);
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

  async getAll(migrationProjectId: string, status?: ValidationStatus, migrationPlanId?: string, validationPhase?: 'pre' | 'post', tenantId?: string): Promise<MigrationValidationEntity[]> {
    const where: Record<string, string> = { migrationProjectId, ...(hasTenant(tenantId) ? { tenantId } : {}) };
    if (status) where['status'] = status;
    if (migrationPlanId !== undefined && migrationPlanId.length > 0) where['migrationPlanId'] = migrationPlanId;
    if (validationPhase !== undefined) where['validationPhase'] = validationPhase;
    return this.validationRepo.find({ where, order: { createdAt: 'ASC' } });
  }

  async findOne(id: string, tenantId?: string): Promise<MigrationValidationEntity> {
    const v = await this.validationRepo.findOne({ where: { id, ...(hasTenant(tenantId) ? { tenantId } : {}) } });
    if (!v) throw new NotFoundException(`Validation ${id} not found`);
    return v;
  }

  async getSummary(migrationProjectId: string, migrationPlanId?: string, validationPhase?: 'pre' | 'post', tenantId?: string): Promise<{
    total: number; passed: number; failed: number; pending: number; running: number; warning: number; skipped: number;
  }> {
    const all = await this.getAll(migrationProjectId, undefined, migrationPlanId, validationPhase, tenantId);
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

  /**
   * Accepts a complete validation suite only when every non-passed check has an
   * explicit operator waiver. The persisted evidence is intentionally non-secret.
   */
  async acceptSuite(
    migrationProjectId: string,
    dto: { migrationPlanId?: string; validationPhase?: 'pre' | 'post'; waivers?: Array<{ validationId: string; reason: string }> },
    user: JwtPayload,
    tenantId?: string,
  ): Promise<ValidationAcceptanceEntity> {
    const validations = await this.getAll(migrationProjectId, undefined, dto.migrationPlanId, dto.validationPhase, tenantId);
    if (dto.migrationPlanId !== undefined && dto.migrationPlanId.length > 0 && validations.length === 0) {
      throw new BadRequestException(`No validations are bound to migration plan ${dto.migrationPlanId}`);
    }
    const byId = new Map(validations.map((v) => [v.id, v]));
    const waivers = dto.waivers ?? [];
    const waiverMap = this.buildWaiverMap(waivers, byId);
    const unresolved = validations.filter((validation) => validation.status !== 'passed' && !waiverMap.has(validation.id));
    if (unresolved.length > 0) {
      throw new BadRequestException(`Validation suite is not acceptable; ${unresolved.length} check(s) require a pass or an explicit waiver`);
    }

    const evidence = {
      validationCount: validations.length,
      migrationPlanId: dto.migrationPlanId ?? null,
      validationPhase: dto.validationPhase ?? null,
      statuses: Object.fromEntries(validations.map((v) => [v.id, v.status])),
      waivers: Object.fromEntries(waiverMap),
    };
    const acceptance = await this.acceptanceRepo.save(this.acceptanceRepo.create({
      migrationProjectId,
      tenantId: tenantId ?? null,
      migrationPlanId: dto.migrationPlanId,
      validationPhase: dto.validationPhase,
      actorId: user.sub,
      evidence,
    }));
    await this.audit?.record({ actor: { id: user.sub, roles: [...(user.realm_access?.roles ?? [])] }, action: 'validation.suite-accepted', outcome: 'success', target: { type: 'migration-project', id: migrationProjectId }, details: { validationCount: validations.length, waiverCount: waiverMap.size } });
    return acceptance;
  }

  private buildWaiverMap(
    waivers: Array<{ validationId: string; reason: string }>,
    validations: Map<string, MigrationValidationEntity>,
  ): Map<string, string> {
    const waiverMap = new Map<string, string>();
    for (const waiver of waivers) {
      const reason = waiver.reason.trim();
      if (!reason) throw new BadRequestException(`Validation waiver ${waiver.validationId} requires a reason`);
      if (!validations.has(waiver.validationId)) throw new BadRequestException(`Validation ${waiver.validationId} is not in this project`);
      if (waiverMap.has(waiver.validationId)) throw new BadRequestException(`Validation ${waiver.validationId} has duplicate waivers`);
      waiverMap.set(waiver.validationId, reason);
    }
    return waiverMap;
  }
}
