import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { TargetAssessmentInput, TargetRule } from './target-rule';
import { TARGET_RULES } from './rules/target';

const ORDER = { blocker: 0, warning: 1, info: 2 } as const;

export function evaluatePhysicalToHyperV(input: TargetAssessmentInput, rules: readonly TargetRule[] = TARGET_RULES): AssessmentFindingV1[] {
  const findings: AssessmentFindingV1[] = [];
  for (const rule of rules) {
    try { findings.push(...rule.evaluate(input)); }
    catch (err) {
      findings.push({ ruleId: rule.id, ruleVersion: rule.version, result: 'unknown', severity: 'warning', title: 'Target rule could not be evaluated', explanation: 'The result is unknown because the rule failed.', evidence: { error: err instanceof Error ? err.message : String(err) }, correctiveActions: ['Report the rule failure and re-run the assessment.'], ref: null });
    }
  }
  return findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.ruleId.localeCompare(b.ruleId));
}
