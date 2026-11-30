// Registry of discovery-time physical rules (M2-04). Owner of the rule files: Agent 3.
import type { PhysicalRule } from '../../rule';
import { alreadyVirtualRule } from './already-virtual.rule';
import { bootGen1IdeLimitRule } from './boot-gen1-ide-limit.rule';
import { diskDynamicRule } from './disk-dynamic.rule';
import { diskMbrOver2TibRule } from './disk-mbr-over-2tib.rule';
import { diskSanBootRule } from './disk-san-boot.rule';
import { inventoryIncompleteRule } from './inventory-incomplete.rule';
import { linuxHvDriversRule } from './linux-hv-drivers.rule';
import { osSupportedRule } from './os-supported.rule';
import { raidSoftwareRule } from './raid-software.rule';
import { volumeEncryptedRule } from './volume-encrypted.rule';

export const PHYSICAL_RULES: readonly PhysicalRule[] = [
  diskDynamicRule,
  diskSanBootRule,
  raidSoftwareRule,
  volumeEncryptedRule,
  diskMbrOver2TibRule,
  bootGen1IdeLimitRule,
  osSupportedRule,
  alreadyVirtualRule,
  linuxHvDriversRule,
  inventoryIncompleteRule,
];
