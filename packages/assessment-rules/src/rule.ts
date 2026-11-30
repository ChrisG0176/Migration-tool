/**
 * Assessment rule interface (owner: Lead Architect; IMPLEMENTATION_PLAN.md §4b).
 *
 * Rules are pure functions over inventory data: no I/O, no clock reads, no randomness.
 * M2 introduces discovery-time rules over a physical inventory. M3-01 adds rules that also take a
 * target (Hyper-V host); they get their own `appliesTo` value and do not change this shape.
 *
 * A rule returns zero or more findings. It returns nothing when it has nothing to say ('pass' is
 * implicit), 'unknown' when the facts it needs are missing (never guessing), and 'warn'/'fail'
 * with the exact facts it used in `evidence`.
 */
import type { AssessmentFindingV1, PhysicalDiscoveryResultV1 } from '@pwt-ms/types';
export type { TargetAssessmentInput, TargetRule } from './target-rule';

export interface PhysicalRule {
  /** Stable id, 'physical.<area>.<what>' (e.g. 'physical.disk.dynamic'). Never reused. */
  id: string;
  /** Bump when the logic changes, so stored findings can be re-evaluated. */
  version: number;
  appliesTo: 'physical';
  evaluate(inventory: PhysicalDiscoveryResultV1): AssessmentFindingV1[];
}
