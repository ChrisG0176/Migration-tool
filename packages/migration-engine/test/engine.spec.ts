import { ApprovalRequiredError, EvidenceRequiredError, InvalidTransitionError, MigrationEngine, assertAllowedScript, assertTransition, executionIdForPlan, hashPlan, type EnginePlan } from '../src';

const plan = (overrides: Partial<EnginePlan> = {}): EnginePlan => ({ id: 'p1', state: 'draft', planHash: hashPlan({ source: 's1', target: 't1' }), approval: null, steps: [{ ordinal: 1, kind: 'create-vm', status: 'pending', attempt: 0, checkpoint: null, evidence: null, error: null }], validationEvidence: [], ...overrides });

describe('MigrationEngine', () => {
  const engine = new MigrationEngine();
  it('derives a stable execution id for one plan revision', () => {
    const firstHash = hashPlan({ source: 's1', target: 't1' });
    expect(executionIdForPlan('p1', firstHash)).toBe(executionIdForPlan('p1', firstHash));
    expect(executionIdForPlan('p1', firstHash)).not.toBe(executionIdForPlan('p1', hashPlan({ source: 's2', target: 't1' })));
  });
  it('hashes equivalent objects identically regardless of property insertion order', () => {
    expect(hashPlan({ z: 1, nested: { beta: 2, alpha: 1 }, a: [{ d: 4, c: 3 }] }))
      .toBe(hashPlan({ a: [{ c: 3, d: 4 }], nested: { alpha: 1, beta: 2 }, z: 1 }));
    expect(hashPlan({ observedAt: new Date('2026-12-17T00:00:00.000Z') }))
      .toBe(hashPlan({ observedAt: '2026-12-17T00:00:00.000Z' }));
  });
  it('enforces the ADR-005 transition table', () => {
    expect(() => assertTransition('draft', 'executing')).toThrow(InvalidTransitionError);
    expect(engine.transition(plan(), 'assessed').state).toBe('assessed');
    expect(engine.transition({ ...plan(), state: 'executing' }, 'validating').state).toBe('validating');
  });
  it('covers terminal and recovery transition boundaries without allowing step bypasses', () => {
    expect(() => assertTransition('completed', 'executing')).toThrow(InvalidTransitionError);
    expect(() => assertTransition('cancelled', 'draft')).toThrow(InvalidTransitionError);
    expect(() => assertTransition('recovering', 'executing')).toThrow(InvalidTransitionError);
    expect(engine.transition({ ...plan(), state: 'failed' }, 'recovering').state).toBe('recovering');
    expect(engine.transition({ ...plan(), state: 'recovery-failed' }, 'recovering').state).toBe('recovering');

    const executing = plan({ state: 'executing' });
    expect(() => engine.completeStep(executing, 1, {})).toThrow(InvalidTransitionError);
    expect(() => engine.failStep(executing, 1, 'not running')).toThrow(InvalidTransitionError);
    const running = engine.startStep(executing, 1);
    const completed = engine.completeStep(running, 1, {});
    expect(completed.steps[0].status).toBe('succeeded');
    expect(() => engine.failStep(completed, 1, 'late failure')).toThrow(InvalidTransitionError);
  });
  it('requires an admin approval whose hash matches the plan', () => {
    const awaiting = plan({ state: 'awaiting-approval' });
    expect(() => engine.approve(awaiting, 'u1', 'engineer')).toThrow(ApprovalRequiredError);
    const approved = engine.approve(awaiting, 'u1', 'admin');
    expect(approved.state).toBe('approved');
    expect(() => engine.assertApprovalCurrent({ ...approved, planHash: 'changed' })).toThrow(ApprovalRequiredError);
  });
  it('is idempotent for completed steps and gates completion on evidence', () => {
    const executing = plan({ state: 'executing' });
    const running = engine.startStep(executing, 1);
    const done = engine.completeStep(running, 1, { vmId: 'vm1' });
    expect(engine.startStep(done, 1)).toEqual(done);
    expect(() => engine.transition({ ...done, state: 'validating' }, 'completed')).toThrow(EvidenceRequiredError);
    const validated = { ...done, state: 'validating' as const, validationEvidence: [{ id: 'v1', probe: 'heartbeat', result: 'pass' as const, observedAt: new Date(), details: {} }] };
    expect(engine.transition(validated, 'completed').state).toBe('completed');
    expect(() => engine.transition({
      ...validated,
      validationEvidence: [...validated.validationEvidence, { id: 'v2', probe: 'network', result: 'fail', observedAt: new Date(), details: {} }],
    }, 'completed')).toThrow(EvidenceRequiredError);
    expect(() => engine.transition({
      ...validated,
      validationEvidence: [{ id: 'v1', probe: 'heartbeat', result: 'unknown', observedAt: new Date(), details: {} }],
    }, 'completed')).toThrow(EvidenceRequiredError);
  });
  it('leaves a failed step resumable with its checkpoint', () => {
    const failed = engine.failStep(engine.startStep(plan({ state: 'executing' }), 1), 1, 'target unavailable', { created: false });
    expect(failed.state).toBe('failed');
    expect(failed.steps[0]).toMatchObject({ status: 'failed', checkpoint: { created: false } });
  });

  it('runs an idempotent step and preserves the checkpoint on executor failure', async () => {
    const executing = plan({ state: 'executing' });
    const succeeded = await engine.runStep(executing, 1, async (_step, checkpoint) => ({ evidence: { ok: true }, checkpoint: { ...checkpoint, created: true } }));
    expect(succeeded.steps[0]).toMatchObject({ status: 'succeeded', evidence: { ok: true }, checkpoint: { created: true }, attempt: 1 });
    expect(await engine.runStep(succeeded, 1, async () => { throw new Error('must not run'); })).toEqual(succeeded);

    const failed = await engine.runStep(executing, 1, async () => { throw new Error('target unavailable'); });
    expect(failed).toMatchObject({ state: 'failed', steps: [{ status: 'failed', error: 'target unavailable' }] });
  });

  it('requires exact script allow-list membership', () => {
    expect(() => assertAllowedScript('Move-VM', ['Move-VM'])).not.toThrow();
    expect(() => assertAllowedScript('Invoke-Expression Move-VM', ['Move-VM'])).toThrow(/allow-list/);
  });

  it('verifies recovery only from fresh passing probe evidence', async () => {
    const recovering = plan({ state: 'recovering' });
    const verified = await engine.verifyRecovery(recovering, [async (current) => ({
      id: 'source-heartbeat', probe: 'source-heartbeat', result: 'pass', observedAt: new Date(), details: { planId: current.id },
    })]);
    expect(verified.state).toBe('recovery-verified');
    expect(verified.validationEvidence).toHaveLength(1);
  });

  it('fails recovery closed for non-passing or throwing probes', async () => {
    const recovering = plan({ state: 'recovering' });
    const failed = await engine.verifyRecovery(recovering, [async () => ({
      id: 'source-disk', probe: 'source-disk', result: 'fail', observedAt: new Date(), details: { healthy: false },
    })]);
    expect(failed.state).toBe('recovery-failed');
    const throwing = await engine.verifyRecovery(recovering, [async () => { throw new Error('source unavailable'); }]);
    expect(throwing.state).toBe('recovery-failed');
    expect(throwing.validationEvidence[0]).toMatchObject({ result: 'unknown', details: { errorType: 'Error' } });
    expect(throwing.validationEvidence[0].details).not.toHaveProperty('error');
  });

  it('requires at least one recovery probe and the recovering state', async () => {
    await expect(engine.verifyRecovery(plan({ state: 'recovering' }), [])).rejects.toThrow(EvidenceRequiredError);
    await expect(engine.verifyRecovery(plan({ state: 'failed' }), [async () => ({
      id: 'probe', probe: 'probe', result: 'pass', observedAt: new Date(), details: {},
    })])).rejects.toThrow(InvalidTransitionError);
  });
});
