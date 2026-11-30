import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { finding, Inventory, RuleMeta, volumeEvidence } from './shared';

const META: RuleMeta = { id: 'physical.raid.software', version: 1 };

const ACTIONS = [
  'Treat this server as a manual P2V: decide per array whether to capture the assembled array device (one virtual disk on Hyper-V) or a single member.',
  'Plan to remove the software RAID configuration on the converted copy (Hyper-V storage provides the redundancy), never on the source.',
  'Verify after first boot that the bootloader, fstab/mdadm.conf (Linux) or the volume layout (Windows) still point to the right device.',
];

/**
 * Warn/warning for every entry in `softwareRaid` (mdadm arrays, Windows dynamic mirror/RAID-5),
 * and for every volume of kind 'md-raid' that is not already listed in `softwareRaid`.
 * Unknown when nothing was found but the 'raid' section has a gap (any warning other than
 * 'not-applicable'), because an array could have been missed.
 */
export const raidSoftwareRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    const out: AssessmentFindingV1[] = [];
    const listed = new Set(inv.softwareRaid.map((r) => r.name));
    for (const r of inv.softwareRaid) {
      out.push(
        finding(META, {
          result: 'warn',
          severity: 'warning',
          title: `Software RAID ${r.name} needs a manual migration decision`,
          explanation:
            'Software RAID (Linux mdadm or a Windows dynamic mirror/RAID-5) is not converted automatically in the first release. ' +
            'Each member disk holds RAID metadata, so the array must be captured deliberately and the RAID layer removed on the copy.',
          evidence: { name: r.name, level: r.level, state: r.state, memberDevices: r.memberDevices, osFamily: inv.os.family },
          correctiveActions: ACTIONS,
          ref: r.name,
        }),
      );
    }
    for (const v of inv.volumes) {
      if (v.kind !== 'md-raid' || listed.has(v.id)) continue;
      out.push(
        finding(META, {
          result: 'warn',
          severity: 'warning',
          title: `Volume ${v.id} is on software RAID`,
          explanation:
            'This volume is built on a software RAID array that discovery could not describe in detail. Software RAID needs a manual migration decision.',
          evidence: volumeEvidence(v),
          correctiveActions: ACTIONS,
          ref: v.id,
        }),
      );
    }
    if (out.length === 0) {
      const gaps = inv.warnings.filter((w) => w.section === 'raid' && w.reason !== 'not-applicable');
      if (gaps.length > 0) {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title: 'Software RAID could not be checked completely',
            explanation:
              'No software RAID was found, but discovery reported a gap in the RAID section, so an array may have been missed.',
            evidence: { raidWarnings: gaps.map((w) => ({ ref: w.ref, reason: w.reason, message: w.message })) },
            correctiveActions: [
              'Fix the reported gap (for example install mdadm or allow "sudo -n mdadm --detail") and re-run discovery, or confirm manually that the server has no software RAID.',
            ],
            ref: null,
          }),
        );
      }
    }
    return out;
  },
};
