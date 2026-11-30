import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { TargetAssessmentInput } from '../../target-rule';

export type TargetMeta = Pick<import('../../target-rule').TargetRule, 'id' | 'version'>;
export type TargetFindingBody = Omit<AssessmentFindingV1, 'ruleId' | 'ruleVersion'>;

export function finding(meta: TargetMeta, body: TargetFindingBody): AssessmentFindingV1 {
  return { ruleId: meta.id, ruleVersion: meta.version, ...body };
}

export function sourceMemoryGb(input: TargetAssessmentInput): number | null {
  const requested = input.requestedMemoryGb;
  if (requested !== undefined && requested !== null) return requested;
  const bytes = input.source.hardware.memoryBytes;
  return bytes === null || bytes === undefined ? null : bytes / (1024 ** 3);
}

export function sourceVcpu(input: TargetAssessmentInput): number | null {
  const requested = input.requestedVcpu;
  if (requested !== undefined && requested !== null) return requested;
  return input.source.hardware.cpuLogicalProcessors;
}

export function unknown(meta: TargetMeta, title: string, explanation: string, evidence: Record<string, unknown>): AssessmentFindingV1 {
  return finding(meta, {
    result: 'unknown', severity: 'warning', title, explanation, evidence,
    correctiveActions: ['Complete discovery of both source and target, then re-run the assessment.'], ref: null,
  });
}
