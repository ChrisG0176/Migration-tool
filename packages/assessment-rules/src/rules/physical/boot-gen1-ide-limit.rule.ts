import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { diskEvidence, finding, GIB, Inventory, isBootOrSystemDisk, noDisksFinding, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.boot.gen1-ide-limit', version: 1 };

/** A Generation 1 VM boots from an IDE disk, which Hyper-V limits to 2040 GiB. */
export const GEN1_IDE_LIMIT_BYTES = 2040 * GIB;

/**
 * Only relevant when the server boots with BIOS (→ Generation 1 VM). bootMode 'uefi' → no findings.
 * For each disk whose boot role is true or null (see isBootOrSystemDisk):
 * - bootMode 'bios', boot role true, sizeBytes > 2040 GiB → fail/blocker
 * - bootMode 'bios', boot role null, sizeBytes > 2040 GiB → unknown (it may be the boot disk)
 * - bootMode 'unknown', sizeBytes > 2040 GiB → unknown
 * - sizeBytes null (bios or unknown mode) → unknown
 * Disks that are explicitly not boot/system disks, or are ≤ 2040 GiB, give no finding.
 * No disks at all with bios/unknown boot mode → unknown.
 */
export const bootGen1IdeLimitRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    const bootMode = inv.firmware.bootMode;
    if (bootMode === 'uefi') return [];
    if (inv.disks.length === 0) return [noDisksFinding(META, 'Generation 1 boot disk size check could not run')];
    const out: AssessmentFindingV1[] = [];
    for (const d of inv.disks) {
      const role = isBootOrSystemDisk(d);
      if (role === false) continue;
      const over = d.sizeBytes === null ? null : d.sizeBytes > GEN1_IDE_LIMIT_BYTES;
      if (over === false) continue;
      const evidence = { ...diskEvidence(d), bootMode, bootOrSystemDisk: role, limitBytes: GEN1_IDE_LIMIT_BYTES };
      if (bootMode === 'bios' && role === true && over === true) {
        out.push(
          finding(META, {
            result: 'fail',
            severity: 'blocker',
            title: `BIOS boot disk ${d.key} is larger than the 2040 GiB Generation 1 limit`,
            explanation:
              'A BIOS server becomes a Generation 1 VM, which must boot from a virtual IDE disk. Hyper-V limits IDE disks to ' +
              '2040 GiB, so this boot disk cannot be attached as the boot device.',
            evidence,
            correctiveActions: [
              'Capture only the boot/system partitions into a boot disk below 2040 GiB and move the remaining data partitions to a separate data disk on the virtual SCSI controller.',
              'If the OS supports UEFI, plan a Generation 2 VM and convert the converted copy to GPT/UEFI (for Windows: MBR2GPT on the VM); never change the source.',
            ],
            ref: d.key,
          }),
        );
      } else {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title: `Could not check the Generation 1 boot disk size limit for disk ${d.key}`,
            explanation:
              'The server may boot with BIOS (Generation 1, IDE boot disk limited to 2040 GiB), but discovery could not confirm ' +
              (bootMode === 'unknown' ? 'the boot mode' : over === null ? 'the size of this disk' : 'whether this disk is the boot disk') +
              '. A BIOS boot disk over 2040 GiB blocks P2V.',
            evidence,
            correctiveActions: [
              'Re-run discovery with administrator/root rights, or confirm manually the boot mode and which disk holds the boot/system volume.',
            ],
            ref: d.key,
          }),
        );
      }
    }
    return out;
  },
};
