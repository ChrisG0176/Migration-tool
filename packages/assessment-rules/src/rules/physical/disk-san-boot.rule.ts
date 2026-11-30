import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { diskEvidence, finding, Inventory, isBootOrSystemDisk, noDisksFinding, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.disk.san-boot', version: 1 };

/**
 * Per disk:
 * - boot/system disk (isBootOrSystemDisk true) with isRemote true → fail/blocker
 * - boot/system disk with isRemote null → unknown
 * - disk whose boot role is unknown (null) with isRemote true or null → unknown (it may be the boot disk)
 * - otherwise no finding.
 * Only `isRemote` decides remoteness; `busType` is quoted as evidence but not used to infer it.
 * No disks at all → unknown.
 */
export const diskSanBootRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    if (inv.disks.length === 0) return [noDisksFinding(META, 'SAN boot check could not run')];
    const out: AssessmentFindingV1[] = [];
    for (const d of inv.disks) {
      const role = isBootOrSystemDisk(d);
      if (role === false || d.isRemote === false) continue;
      const evidence = { ...diskEvidence(d), bootOrSystemDisk: role };
      if (role === true && d.isRemote === true) {
        out.push(
          finding(META, {
            result: 'fail',
            severity: 'blocker',
            title: `Server boots from SAN disk ${d.key}`,
            explanation:
              'The boot or system disk is a remote LUN (iSCSI or Fibre Channel). Boot-from-SAN servers are not supported for P2V ' +
              'in the first release: the boot path depends on HBA/initiator configuration that does not exist in a Hyper-V VM.',
            evidence,
            correctiveActions: [
              'Migrate this server with a storage-level procedure agreed with the storage team (for example presenting a copy of the LUN to the Hyper-V host), tracked as a manual migration.',
              'Alternatively, rebuild the workload on a new Hyper-V VM and migrate the application and data.',
            ],
            ref: d.key,
          }),
        );
      } else {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title:
              role === true
                ? `Could not tell whether boot disk ${d.key} is a SAN disk`
                : `Could not tell whether remote-capable disk ${d.key} is the boot disk`,
            explanation:
              role === true
                ? 'Discovery could not read whether the boot or system disk is local or a SAN LUN. Booting from SAN blocks P2V, so this must be confirmed.'
                : 'Discovery could not tell whether this disk holds the boot or system volume, and it is (or may be) a SAN LUN. Booting from SAN blocks P2V, so this must be confirmed.',
            evidence,
            correctiveActions: [
              'Re-run discovery with administrator/root rights, or confirm with the server and storage teams which disk the server boots from and whether it is a SAN LUN.',
            ],
            ref: d.key,
          }),
        );
      }
    }
    return out;
  },
};
