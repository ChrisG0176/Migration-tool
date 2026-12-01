export interface ValidationLifecycleRecord {
  validationPhase?: 'pre' | 'post';
  status: 'pending' | 'running' | 'passed' | 'failed' | 'warning' | 'skipped';
  result?: string | null;
  evidence?: Record<string, unknown> | null;
}

export function validationLifecycleLabel(record: ValidationLifecycleRecord): string {
  const phase = record.validationPhase ?? 'project';
  return `${phase}:${record.status}`;
}

export function hasValidationEvidence(record: ValidationLifecycleRecord): boolean {
  return Boolean(record.evidence && Object.keys(record.evidence).length > 0);
}
