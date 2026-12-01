import { describe, expect, it } from 'vitest';
import { hasValidationEvidence, validationLifecycleLabel } from './presentation';

describe('validation lifecycle presentation', () => {
  it('labels plan-bound pre and post results without inventing legacy states', () => {
    expect(validationLifecycleLabel({ validationPhase: 'pre', status: 'passed' })).toBe('pre:passed');
    expect(validationLifecycleLabel({ validationPhase: 'post', status: 'failed' })).toBe('post:failed');
    expect(validationLifecycleLabel({ status: 'pending' })).toBe('project:pending');
  });

  it('only treats non-empty evidence as execution evidence', () => {
    expect(hasValidationEvidence({ status: 'passed', evidence: { observedStatus: 'passed' } })).toBe(true);
    expect(hasValidationEvidence({ status: 'passed', evidence: {} })).toBe(false);
    expect(hasValidationEvidence({ status: 'pending', evidence: null })).toBe(false);
  });
});
