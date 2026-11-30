export { targetCpuCapacityRule } from './cpu.rule';
export { targetMemoryCapacityRule } from './memory.rule';
export { targetStorageCapacityRule } from './storage.rule';
export { targetNetworkMappingRule } from './network.rule';

import type { TargetRule } from '../../target-rule';
import { targetCpuCapacityRule } from './cpu.rule';
import { targetMemoryCapacityRule } from './memory.rule';
import { targetStorageCapacityRule } from './storage.rule';
import { targetNetworkMappingRule } from './network.rule';

export const TARGET_RULES: readonly TargetRule[] = [targetCpuCapacityRule, targetMemoryCapacityRule, targetStorageCapacityRule, targetNetworkMappingRule];
