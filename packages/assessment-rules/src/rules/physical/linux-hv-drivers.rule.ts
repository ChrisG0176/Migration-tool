import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { finding, Inventory, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.linux.hv-drivers', version: 1 };

/** Drivers a Linux guest needs to boot (VMBus, synthetic SCSI) and reach the network on Hyper-V. */
export const REQUIRED_HV_MODULES = ['hv_vmbus', 'hv_storvsc', 'hv_netvsc'] as const;

/**
 * Linux only (Windows → no finding).
 * hypervGuestSupport null → unknown/warning.
 * Any of hv_vmbus, hv_storvsc, hv_netvsc missing from modulesAvailable ∪ modulesLoaded → fail/blocker.
 * Whether the modules are also inside the initramfs is checked in M3 (P2V_IMPLEMENTATION.md §2 step 6).
 */
export const linuxHvDriversRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    if (inv.os.family !== 'linux') return [];
    const support = inv.hypervGuestSupport;
    const base = { kernelVersion: inv.os.kernelVersion, distributionId: inv.os.distributionId, required: [...REQUIRED_HV_MODULES] };
    if (support === null) {
      return [
        finding(META, {
          result: 'unknown',
          severity: 'warning',
          title: 'Hyper-V guest drivers could not be checked',
          explanation:
            'Discovery could not read which kernel modules are loaded or available. Without hv_vmbus, hv_storvsc and hv_netvsc ' +
            'the converted VM cannot find its disk or network on Hyper-V, so this must be confirmed.',
          evidence: { ...base, hypervGuestSupport: null },
          correctiveActions: [
            'Check the discovery warnings, then re-run discovery; or confirm manually with "modinfo hv_vmbus hv_storvsc hv_netvsc" on the source.',
          ],
          ref: null,
        }),
      ];
    }
    const present = new Set([...support.modulesAvailable, ...support.modulesLoaded]);
    const missing = REQUIRED_HV_MODULES.filter((m) => !present.has(m));
    if (missing.length === 0) return [];
    return [
      finding(META, {
        result: 'fail',
        severity: 'blocker',
        title: `Hyper-V guest drivers missing: ${missing.join(', ')}`,
        explanation:
          'The running kernel does not provide the Hyper-V guest drivers it needs: hv_vmbus (VMBus), hv_storvsc (boot disk) ' +
          'and hv_netvsc (network). Without them the converted VM will not find its root disk or network on Hyper-V.',
        evidence: { ...base, missing, modulesLoaded: support.modulesLoaded, modulesAvailable: support.modulesAvailable },
        correctiveActions: [
          'Before capture, the operator installs or boots a distribution kernel built with the Hyper-V drivers (CONFIG_HYPERV, ' +
            'CONFIG_HYPERV_STORAGE, CONFIG_HYPERV_NET); this is an operator change on the source, never done by the platform. Then re-run discovery.',
          'Alternatively, plan to inject the drivers into the kernel and initramfs of the converted copy (for example from rescue media) before its first boot.',
        ],
        ref: null,
      }),
    ];
  },
};
