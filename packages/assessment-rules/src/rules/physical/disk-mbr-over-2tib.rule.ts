import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { diskEvidence, finding, Inventory, noDisksFinding, RuleMeta, TIB } from './shared';

const META: RuleMeta = { id: 'physical.disk.mbr-over-2tib', version: 1 };

/** 2 TiB = 2^41 bytes: the most an MBR partition table can address with 512-byte sectors. */
export const MBR_LIMIT_BYTES = 2 * TIB;

/**
 * Per disk:
 * - partitionStyle 'mbr' and sizeBytes > 2^41 → warn/warning
 * - partitionStyle 'mbr' and sizeBytes null → unknown
 * - partitionStyle 'unknown' and (sizeBytes null or > 2^41) → unknown
 * - otherwise (gpt, raw, or ≤ 2 TiB) → no finding.
 * No disks at all → unknown.
 */
export const diskMbrOver2TibRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    if (inv.disks.length === 0) return [noDisksFinding(META, 'MBR size check could not run')];
    const out: AssessmentFindingV1[] = [];
    for (const d of inv.disks) {
      const over = d.sizeBytes === null ? null : d.sizeBytes > MBR_LIMIT_BYTES;
      const evidence = { ...diskEvidence(d), limitBytes: MBR_LIMIT_BYTES };
      if (d.partitionStyle === 'mbr' && over === true) {
        out.push(
          finding(META, {
            result: 'warn',
            severity: 'warning',
            title: `MBR disk ${d.key} is larger than 2 TiB`,
            explanation:
              'An MBR partition table cannot address more than 2 TiB, so space beyond that is unusable now and stays unusable on ' +
              'the converted VHDX. MBR system disks also force a Generation 1 VM (BIOS boot).',
            evidence,
            correctiveActions: [
              'Confirm that no partition on this disk extends beyond 2 TiB and size the target virtual disk accordingly.',
              'If the extra capacity is needed, convert the converted copy to GPT after migration (for a Windows system disk: MBR2GPT on the VM, ' +
                'then switch to UEFI); never change the source.',
            ],
            ref: d.key,
          }),
        );
      } else if ((d.partitionStyle === 'mbr' && over === null) || (d.partitionStyle === 'unknown' && over !== false)) {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title: `Could not check the MBR size limit for disk ${d.key}`,
            explanation:
              'Discovery could not read the partition style or the size of this disk, so it is unknown whether it is an MBR disk over 2 TiB.',
            evidence,
            correctiveActions: ['Re-run discovery with administrator/root rights, or check the partition style and size of the disk manually.'],
            ref: d.key,
          }),
        );
      }
    }
    return out;
  },
};
