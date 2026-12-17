import { ValidationService } from '../src/validation/validation.service';
import { ValidationProbeRegistry } from '../src/validation/probes/validation-probe.registry';
import { ValidationExecutionEvidenceEntity } from '../src/validation/entities/validation-execution-evidence.entity';

const validation = (overrides: Record<string, unknown> = {}) => ({
  id: 'check-1', migrationProjectId: 'project-1', migrationPlanId: 'plan-1', validationPhase: 'pre',
  validationType: 'source-health', description: 'Source health', status: 'pending', ...overrides,
});

describe('validation execution lifecycle', () => {
  const makeService = (checks: Array<Record<string, unknown>>, probe: 'pass' | 'fail' | 'skip' | 'throw' = 'pass') => {
    const validationRepo = {
      find: jest.fn().mockResolvedValue(checks),
      save: jest.fn(async (value: unknown) => value),
    };
    const evidenceRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: unknown) => value),
      save: jest.fn(async (value: unknown) => value),
    };
    const registry = new ValidationProbeRegistry();
    registry.register('source-health', async () => {
      if (probe === 'throw') throw new Error('WinRM unavailable');
      if (probe === 'fail') return { status: 'failed', result: 'Source unhealthy', evidence: { healthy: false } };
      if (probe === 'skip') return { status: 'skipped', result: 'Probe unavailable', evidence: { probeRegistered: false } };
      return { status: 'passed', result: 'Source healthy', evidence: { healthy: true } };
    });
    const service = new ValidationService(
      validationRepo as never,
      {} as never,
      {} as never,
      evidenceRepo as unknown as import('typeorm').Repository<ValidationExecutionEvidenceEntity>,
      undefined,
      registry,
    );
    return { service, validationRepo, evidenceRepo };
  };

  it('passes all mandatory checks and persists execution evidence', async () => {
    const { service, evidenceRepo } = makeService([validation()]);
    const result = await service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-1');
    expect(result).toMatchObject({ status: 'passed', migrationPlanId: 'plan-1', executionId: 'execution-1' });
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'execution-1', validationPhase: 'pre' }));
  });

  it('scopes plan validation selection and evidence to the execution tenant', async () => {
    const { service, validationRepo, evidenceRepo } = makeService([validation({ tenantId: 'tenant-a' })]);
    const result = await service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-tenant', 'tenant-a');

    expect(result.status).toBe('passed');
    expect(validationRepo.find).toHaveBeenCalledWith({
      where: expect.objectContaining({ migrationProjectId: 'project-1', migrationPlanId: 'plan-1', validationPhase: 'pre', tenantId: 'tenant-a' }),
      order: { createdAt: 'ASC' },
    });
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a' }));
  });

  it.each([
    ['failed validation', 'fail', 'failed', 'validation'],
    ['unknown validation', 'skip', 'unknown', 'validation'],
    ['probe infrastructure failure', 'throw', 'unknown', 'infrastructure'],
  ])('distinguishes %s', async (_label, probe, status, failureKind) => {
    const { service, evidenceRepo } = makeService([validation()], probe as 'fail' | 'skip' | 'throw');
    const result = await service.runPlanSuite('project-1', 'plan-1', 'post', 'execution-2');
    expect(result).toMatchObject({ status, failureKind });
    if (probe === 'throw') {
      expect(result.checks[0]).toMatchObject({ result: 'Validation probe infrastructure failed; result is unknown', evidence: { reason: 'probe-infrastructure-error', errorType: 'Error' } });
      expect(JSON.stringify(evidenceRepo.save.mock.calls[0][0])).not.toContain('WinRM unavailable');
    }
  });

  it('passes a post-migration suite and records its phase', async () => {
    const { service, evidenceRepo } = makeService([validation({ validationPhase: 'post' })]);
    await expect(service.runPlanSuite('project-1', 'plan-1', 'post', 'execution-post'))
      .resolves.toMatchObject({ status: 'passed', validationPhase: 'post' });
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ executionId: 'execution-post', validationPhase: 'post' }));
  });

  it('returns an infrastructure failure when evidence persistence is unavailable', async () => {
    const validationRepo = { find: jest.fn(), save: jest.fn() };
    const service = new ValidationService(validationRepo as never, {} as never, {} as never);
    await expect(service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-no-store'))
      .resolves.toMatchObject({ status: 'unknown', failureKind: 'infrastructure' });
  });

  it('fails closed when mandatory checks are missing', async () => {
    const { service } = makeService([]);
    await expect(service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-3')).resolves.toMatchObject({ status: 'failed', failureKind: 'validation', checks: [] });
  });

  it('reuses evidence for a retried execution instead of running the probe again', async () => {
    const { service, evidenceRepo } = makeService([validation()]);
    const existing = { validationId: 'check-1', executionId: 'execution-4', validationPhase: 'pre', status: 'passed', result: 'previous pass', evidence: { healthy: true } };
    evidenceRepo.findOne.mockResolvedValue(existing);
    const result = await service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-4');
    expect(result).toMatchObject({ status: 'passed', checks: [{ reused: true }] });
    expect(evidenceRepo.save).not.toHaveBeenCalled();
  });

  it('coalesces concurrent deliveries under the same execution id', async () => {
    const { service, evidenceRepo } = makeService([validation()]);
    const [first, second] = await Promise.all([
      service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-concurrent'),
      service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-concurrent'),
    ]);
    expect(first.status).toBe('passed');
    expect(second.status).toBe('passed');
    expect(evidenceRepo.save).toHaveBeenCalledTimes(1);
    expect(second.checks[0].reused).toBe(true);
  });

  it('reuses evidence when a separate worker wins the unique insert race', async () => {
    const { service, validationRepo, evidenceRepo } = makeService([validation()]);
    const winner = {
      validationId: 'check-1', executionId: 'execution-db-race', validationPhase: 'pre',
      status: 'passed', result: 'winner', evidence: { healthy: true },
    };
    evidenceRepo.save.mockRejectedValueOnce({ code: '23505' });
    evidenceRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);

    await expect(service.runPlanSuite('project-1', 'plan-1', 'pre', 'execution-db-race'))
      .resolves.toMatchObject({ status: 'passed', checks: [{ reused: true, result: 'winner' }] });
    expect(validationRepo.save).not.toHaveBeenCalled();
  });

  it('does not select checks from another project', async () => {
    const { service } = makeService([]);
    await expect(service.runPlanSuite('project-2', 'plan-1', 'pre', 'execution-5')).resolves.toMatchObject({ status: 'failed', failureKind: 'validation', checks: [] });
  });
});
