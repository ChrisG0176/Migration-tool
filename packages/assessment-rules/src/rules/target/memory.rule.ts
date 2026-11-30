import type { TargetRule } from '../../target-rule';
import { finding, sourceMemoryGb, unknown } from './shared';

const META = { id: 'target.memory.capacity', version: 1 } as const;

export const targetMemoryCapacityRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const required = sourceMemoryGb(input);
    const available = input.target.freeRamGb;
    const evidence = { requiredMemoryGb: required, targetFreeRamGb: available };
    if (required === null || available === null) return [unknown(META, 'Target memory capacity could not be assessed', 'Source memory or target free memory is unknown.', evidence)];
    if (required <= available) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Target has insufficient free memory',
      explanation: `The migration requests ${required.toFixed(2)} GiB but the target reports only ${available.toFixed(2)} GiB free.`,
      evidence, correctiveActions: ['Free memory on the target, choose another host, or reduce the VM memory allocation.'], ref: null,
    })];
  },
};
