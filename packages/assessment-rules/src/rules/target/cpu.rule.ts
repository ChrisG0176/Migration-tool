import type { TargetRule } from '../../target-rule';
import { finding, sourceVcpu, unknown } from './shared';

const META = { id: 'target.cpu.capacity', version: 1 } as const;

export const targetCpuCapacityRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const required = sourceVcpu(input);
    const available = input.target.cpuLogicalProcessors;
    const evidence = { requiredVcpu: required, targetLogicalProcessors: available };
    if (required === null || available === null) return [unknown(META, 'CPU capacity could not be assessed', 'Source or target CPU capacity is unknown.', evidence)];
    if (required <= available) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Target has insufficient logical processors',
      explanation: `The migration requests ${required} vCPUs but the target reports only ${available} logical processors.`,
      evidence, correctiveActions: ['Select a target with more CPU capacity or reduce the requested VM vCPU count.'], ref: null,
    })];
  },
};
