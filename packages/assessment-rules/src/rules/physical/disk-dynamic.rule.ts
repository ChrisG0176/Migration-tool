import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { diskEvidence, finding, Inventory, noDisksFinding, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.disk.dynamic', version: 1 };

/**
 * Fail/blocker for every disk with isDynamic === true; unknown for every disk with isDynamic === null.
 * Linux disks report isDynamic false by contract. No disks at all → unknown.
 */
export const diskDynamicRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    if (inv.disks.length === 0) return [noDisksFinding(META, 'Dynamic disk check could not run')];
    const out: AssessmentFindingV1[] = [];
    for (const d of inv.disks) {
      if (d.isDynamic === true) {
        out.push(
          finding(META, {
            result: 'fail',
            severity: 'blocker',
            title: `Disk ${d.key} is a Windows dynamic disk`,
            explanation:
              'Dynamic disks (Logical Disk Manager) are not supported for P2V to Hyper-V in the first release. ' +
              'The LDM metadata and spanned, striped or mirrored volumes do not convert reliably to a bootable VHDX.',
            evidence: { ...diskEvidence(d), osName: inv.os.name },
            correctiveActions: [
              `Convert disk ${d.key} from dynamic to basic before capture (an operator task; the platform will not change the source). ` +
                'Converting a dynamic disk to basic without data loss usually needs a third-party tool or a backup and restore.',
              'Alternatively, migrate the data on this disk separately (for example by file copy) and capture only the basic disks.',
            ],
            ref: d.key,
          }),
        );
      } else if (d.isDynamic === null) {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title: `Could not tell whether disk ${d.key} is dynamic`,
            explanation:
              'Discovery could not read whether this disk is a dynamic (LDM) disk. Dynamic disks block P2V, so this must be confirmed.',
            evidence: diskEvidence(d),
            correctiveActions: [
              'Re-run discovery with local administrator rights, or check in Disk Management whether the disk is shown as "Dynamic".',
            ],
            ref: d.key,
          }),
        );
      }
    }
    return out;
  },
};
