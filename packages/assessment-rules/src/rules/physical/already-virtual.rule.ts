import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { finding, Inventory, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.already-virtual', version: 1 };

/**
 * isVirtual true → warn/warning (Hyper-V platform → "use the V2V workflow").
 * isVirtual false → no finding.
 * isVirtual null → deliberately no finding: whether the server is virtual is not a migration
 * blocker by itself, and a missing hardware section is already reported by
 * `physical.inventory.incomplete` (privilege gaps) and the run's warnings. Emitting an extra
 * unknown here would duplicate that signal on every partial Linux run without sudo (dmidecode).
 */
export const alreadyVirtualRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    const hw = inv.hardware;
    if (hw.isVirtual !== true) return [];
    const evidence = {
      isVirtual: hw.isVirtual,
      virtualPlatform: hw.virtualPlatform,
      manufacturer: hw.manufacturer,
      model: hw.model,
    };
    if (hw.virtualPlatform?.toLowerCase() === 'hyperv') {
      return [
        finding(META, {
          result: 'warn',
          severity: 'warning',
          title: 'This server is already a Hyper-V VM: use the V2V workflow',
          explanation:
            'Discovery shows this server runs on Hyper-V. Moving it with P2V would re-image a VM that Hyper-V can move ' +
            'natively; the V2V workflow (live migration or export/import) keeps the VM configuration and is less risky.',
          evidence,
          correctiveActions: [
            'Register the Hyper-V host that runs this VM and use the V2V workflow instead of P2V.',
            'Remove this server from the P2V scope once the V2V migration is planned.',
          ],
          ref: null,
        }),
      ];
    }
    return [
      finding(META, {
        result: 'warn',
        severity: 'warning',
        title: `This server is already a virtual machine (${hw.virtualPlatform ?? 'unknown platform'})`,
        explanation:
          'Discovery shows this "physical" server is a VM on another hypervisor. P2V still works, but the guest carries ' +
          'drivers and tools of the source hypervisor, and a dedicated V2V conversion may be the better route.',
        evidence,
        correctiveActions: [
          'Confirm with the platform owner that P2V is the intended method for this VM.',
          `Plan to remove the ${hw.virtualPlatform ?? 'source hypervisor'} guest tools on the converted copy after the first boot on Hyper-V, never on the source.`,
        ],
        ref: null,
      }),
    ];
  },
};
