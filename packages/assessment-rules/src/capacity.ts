import type { AssessmentFindingV1 } from '@pwt-ms/types';

export interface CapacityWorkload {
  id: string;
  waveNumber: number;
  vcpu: number | null;
  memoryGb: number | null;
  storageGb: number | null;
}

export interface CapacityPlanInput {
  planId: string;
  availableVcpu: number | null;
  availableMemoryGb: number | null;
  availableStorageGb: number | null;
  workloads: CapacityWorkload[];
  /** Reserve applied to requested resources before comparing with capacity. */
  headroomPercent?: number;
}

export interface CapacitySummary {
  planId: string;
  headroomPercent: number;
  total: { vcpu: number | null; memoryGb: number | null; storageGb: number | null };
  waves: Array<{
    waveNumber: number;
    workloadIds: string[];
    vcpu: number | null;
    memoryGb: number | null;
    storageGb: number | null;
  }>;
  findings: AssessmentFindingV1[];
}

const RULE_VERSION = 1;

function sum(values: Array<number | null>): number | null {
  return values.some((value) => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function reserve(value: number | null, headroomPercent: number): number | null {
  return value === null ? null : value * (1 + headroomPercent / 100);
}

function finding(
  resource: 'vcpu' | 'memoryGb' | 'storageGb',
  scope: 'plan' | number,
  requested: number | null,
  available: number | null,
  headroomPercent: number,
): AssessmentFindingV1 {
  const label = resource === 'vcpu' ? 'vCPU' : resource === 'memoryGb' ? 'memory' : 'storage';
  const scopeLabel = scope === 'plan' ? 'plan' : `wave ${scope}`;
  if (requested === null || available === null) {
    return {
      ruleId: `capacity.${resource}.${scope === 'plan' ? 'plan' : 'wave'}`,
      ruleVersion: RULE_VERSION,
      result: 'unknown', severity: 'warning',
      title: `${label} capacity is unknown for ${scopeLabel}`,
      explanation: `The ${label} requirement or available capacity is incomplete for ${scopeLabel}; capacity was not guessed.`,
      evidence: { scope, resource, requested, available, headroomPercent },
      correctiveActions: ['Collect complete target capacity and workload inventory, then re-run capacity planning.'], ref: null,
    };
  }
  const result = requested <= available ? 'pass' : 'fail';
  return {
    ruleId: `capacity.${resource}.${scope === 'plan' ? 'plan' : 'wave'}`,
    ruleVersion: RULE_VERSION,
    result, severity: result === 'fail' ? 'blocker' : 'info',
    title: `${label} capacity ${result === 'pass' ? 'fits' : 'is overcommitted'} for ${scopeLabel}`,
    explanation: result === 'pass'
      ? `${scopeLabel} requires ${requested} ${label} including ${headroomPercent}% headroom, within ${available} available.`
      : `${scopeLabel} requires ${requested} ${label} including ${headroomPercent}% headroom, exceeding ${available} available.`,
    evidence: { scope, resource, requested, available, headroomPercent, excess: Math.max(0, requested - available) },
    correctiveActions: result === 'pass' ? [] : ['Reduce the wave size, add target capacity, or allocate the workloads to another host.'], ref: null,
  };
}

export function assessCapacity(input: CapacityPlanInput): CapacitySummary {
  const headroomPercent = input.headroomPercent ?? 20;
  if (!Number.isFinite(headroomPercent) || headroomPercent < 0 || headroomPercent > 1000) {
    throw new Error('headroomPercent must be between 0 and 1000');
  }
  const waveNumbers = [...new Set(input.workloads.map((workload) => workload.waveNumber))].sort((a, b) => a - b);
  const waves = waveNumbers.map((waveNumber) => {
    const workloads = input.workloads.filter((workload) => workload.waveNumber === waveNumber);
    return {
      waveNumber,
      workloadIds: workloads.map((workload) => workload.id),
      vcpu: reserve(sum(workloads.map((workload) => workload.vcpu)), headroomPercent),
      memoryGb: reserve(sum(workloads.map((workload) => workload.memoryGb)), headroomPercent),
      storageGb: reserve(sum(workloads.map((workload) => workload.storageGb)), headroomPercent),
    };
  });
  const total = {
    vcpu: reserve(sum(input.workloads.map((workload) => workload.vcpu)), headroomPercent),
    memoryGb: reserve(sum(input.workloads.map((workload) => workload.memoryGb)), headroomPercent),
    storageGb: reserve(sum(input.workloads.map((workload) => workload.storageGb)), headroomPercent),
  };
  const findings = [
    finding('vcpu', 'plan', total.vcpu, input.availableVcpu, headroomPercent),
    finding('memoryGb', 'plan', total.memoryGb, input.availableMemoryGb, headroomPercent),
    finding('storageGb', 'plan', total.storageGb, input.availableStorageGb, headroomPercent),
    ...waves.flatMap((wave) => [
      finding('vcpu', wave.waveNumber, wave.vcpu, input.availableVcpu, headroomPercent),
      finding('memoryGb', wave.waveNumber, wave.memoryGb, input.availableMemoryGb, headroomPercent),
      finding('storageGb', wave.waveNumber, wave.storageGb, input.availableStorageGb, headroomPercent),
    ]),
  ];
  return { planId: input.planId, headroomPercent, total, waves, findings };
}
