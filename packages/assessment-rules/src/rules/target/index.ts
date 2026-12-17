export { targetCpuCapacityRule } from './cpu.rule';
export { targetMemoryCapacityRule } from './memory.rule';
export { targetStorageCapacityRule } from './storage.rule';
export { targetNetworkMappingRule } from './network.rule';
export { targetBootGenerationRule } from './boot-generation.rule';
export { targetSecureBootRule } from './secure-boot.rule';
export { targetLinuxDriversRule } from './linux-drivers.rule';
export { targetConfigVersionRule } from './config-version.rule';
export { targetWindowsStorageDriverRule } from './windows-storage-driver.rule';
export { targetGuestCapabilityRule } from './guest-capability.rule';

import type { TargetRule } from '../../target-rule';
import { targetCpuCapacityRule } from './cpu.rule';
import { targetMemoryCapacityRule } from './memory.rule';
import { targetStorageCapacityRule } from './storage.rule';
import { targetNetworkMappingRule } from './network.rule';
import { targetBootGenerationRule } from './boot-generation.rule';
import { targetSecureBootRule } from './secure-boot.rule';
import { targetLinuxDriversRule } from './linux-drivers.rule';
import { targetConfigVersionRule } from './config-version.rule';
import { targetWindowsStorageDriverRule } from './windows-storage-driver.rule';
import { targetGuestCapabilityRule } from './guest-capability.rule';

export const TARGET_RULES: readonly TargetRule[] = [
  targetCpuCapacityRule, targetMemoryCapacityRule, targetStorageCapacityRule, targetNetworkMappingRule,
  targetBootGenerationRule, targetSecureBootRule, targetLinuxDriversRule,
  targetConfigVersionRule, targetWindowsStorageDriverRule, targetGuestCapabilityRule,
];
