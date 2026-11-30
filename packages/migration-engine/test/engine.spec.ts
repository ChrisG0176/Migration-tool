import { ApprovalRequiredError, EvidenceRequiredError, InvalidTransitionError, MigrationEngine, assertTransition, hashPlan, type EnginePlan } from '../src';

const plan = (overrides: Partial<EnginePlan> = {}): EnginePlan => ({ id: 'p1', state: 'draft', planHash: hashPlan({ source: 's1', target: 't1' }), approval: null, steps: [{ ordinal: 1, kind: 'create-vm', status: 'pending', attempt: 0, checkpoint: null, evidence: null, error: null }], validationEvidence: [], ...overrides });

describe('MigrationEngine', () => {
  const engine = new MigrationEngine();
  it('enforces the ADR-005 transition table', () => {
    expect(() => assertTransition('draft', 'executing')).toThrow(InvalidTransitionError);
    expect(engine.transition(plan(), 'assessed').state).toBe('assessed');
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
  });
  it('leaves a failed step resumable with its checkpoint', () => {
    const failed = engine.failStep(engine.startStep(plan({ state: 'executing' }), 1), 1, 'target unavailable', { created: false });
    expect(failed.state).toBe('failed');
    expect(failed.steps[0]).toMatchObject({ status: 'failed', checkpoint: { created: false } });
  });
});
