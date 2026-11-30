import type { AssessmentFindingV1, PhysicalDiscoveryResultV1 } from '@pwt-ms/types';
import type { PhysicalRule } from './rule';
import { PHYSICAL_RULES } from './rules/physical';

const SEVERITY_ORDER = { blocker: 0, warning: 1, info: 2 } as const;

/**
 * Runs every physical rule and returns findings sorted blocker → warning → info, then by rule id.
 * A rule that throws is a bug in the rule: it becomes an 'unknown' finding instead of hiding the
 * other findings, and its message is kept as evidence.
 */
export function evaluatePhysical(
  inventory: PhysicalDiscoveryResultV1,
  rules: readonly PhysicalRule[] = PHYSICAL_RULES,
): AssessmentFindingV1[] {
  const out: AssessmentFindingV1[] = [];
  for (const rule of rules) {
    try {
      out.push(...rule.evaluate(inventory));
    } catch (err) {
      out.push({
        ruleId: rule.id,
        ruleVersion: rule.version,
        result: 'unknown',
        severity: 'warning',
        title: 'Rule could not be evaluated',
        explanation: 'The rule failed while reading the inventory. The result is unknown, not passed.',
        evidence: { error: err instanceof Error ? err.message : String(err) },
        correctiveActions: ['Report this as a defect; re-run discovery after the fix.'],
        ref: null,
      });
    }
  }
  return out.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.ruleId.localeCompare(b.ruleId),
  );
}

/** Version tag of the rule set, stored next to the findings. */
export function physicalRulesVersion(rules: readonly PhysicalRule[] = PHYSICAL_RULES): string {
  return rules.map((r) => `${r.id}@${r.version}`).sort().join(',');
}
