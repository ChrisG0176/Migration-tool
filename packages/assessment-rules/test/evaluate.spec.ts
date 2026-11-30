import type { AssessmentFindingV1 } from '@pwt-ms/types';
import { evaluatePhysical, physicalRulesVersion, PhysicalRule } from '../src';

const finding = (ruleId: string, severity: AssessmentFindingV1['severity']): AssessmentFindingV1 => ({
  ruleId, ruleVersion: 1, result: 'warn', severity, title: ruleId, explanation: 'x', evidence: {}, correctiveActions: [], ref: null,
});
const rule = (id: string, impl: PhysicalRule['evaluate']): PhysicalRule => ({ id, version: 1, appliesTo: 'physical', evaluate: impl });
// The runner never reads the inventory itself.
const inv = {} as never;

describe('evaluatePhysical', () => {
  it('sorts blocker → warning → info, then by rule id', () => {
    const out = evaluatePhysical(inv, [
      rule('b', () => [finding('b', 'info')]),
      rule('a', () => [finding('a', 'warning')]),
      rule('c', () => [finding('c', 'blocker')]),
    ]);
    expect(out.map((f) => f.ruleId)).toEqual(['c', 'a', 'b']);
  });

  it('turns a throwing rule into an unknown finding and keeps the others', () => {
    const out = evaluatePhysical(inv, [rule('boom', () => { throw new Error('bad'); }), rule('ok', () => [finding('ok', 'info')])]);
    expect(out).toHaveLength(2);
    expect(out.find((f) => f.ruleId === 'boom')).toMatchObject({ result: 'unknown', evidence: { error: 'bad' } });
  });

  it('builds a stable version tag', () => {
    expect(physicalRulesVersion([rule('z', () => []), { ...rule('a', () => []), version: 3 }])).toBe('a@3,z@1');
  });
});
