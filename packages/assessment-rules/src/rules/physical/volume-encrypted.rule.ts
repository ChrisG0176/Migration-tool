import type { AssessmentFindingV1, PhysicalVolumeV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { finding, Inventory, noVolumesFinding, RuleMeta, volumeEvidence } from './shared';

const META: RuleMeta = { id: 'physical.volume.encrypted', version: 1 };

function name(v: PhysicalVolumeV1): string {
  return v.driveLetter ? `${v.driveLetter}:` : v.mountPoints[0] ?? v.id;
}

/**
 * Per volume: encryption 'bitlocker' or 'luks' → warn/warning; 'unknown' → unknown/warning;
 * 'none' → no finding. No volumes at all → unknown.
 * The platform never suspends BitLocker or unlocks LUKS on the source (P2V_IMPLEMENTATION.md §1);
 * the corrective actions are operator steps.
 */
export const volumeEncryptedRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    if (inv.volumes.length === 0) return [noVolumesFinding(META, 'Volume encryption check could not run')];
    const out: AssessmentFindingV1[] = [];
    for (const v of inv.volumes) {
      const evidence = { ...volumeEvidence(v), osFamily: inv.os.family, tpmPresent: inv.firmware.tpmPresent, bitlockerProtectionStatus: v.bitlockerProtectionStatus };
      if (v.encryption === 'bitlocker') {
        if (v.bitlockerProtectionStatus === 'suspended' || v.bitlockerProtectionStatus === 'off') continue;
        out.push(
          finding(META, {
            result: 'warn',
            severity: 'warning',
            title: `Volume ${name(v)} is encrypted with BitLocker`,
            explanation:
              'BitLocker keys are usually sealed to the physical TPM. After P2V the VM has a different (or no) TPM, so the copy ' +
              'will ask for the recovery key at boot, or the captured image may be unreadable. The platform never suspends ' +
              'BitLocker or changes the source.',
            evidence,
            correctiveActions: [
              `Suspend BitLocker on volume ${name(v)} before capture (for example "Suspend-BitLocker -MountPoint ${name(v)} -RebootCount 0"); ` +
                'the platform will not do this. Resume it on the source afterwards if the source stays in service.',
              `Make sure the BitLocker recovery key for ${name(v)} is available before capture.`,
              'After migration, re-enable BitLocker on the VM with a virtual TPM (Generation 2, key protector added on the copy) if encryption is required.',
            ],
            ref: v.id,
          }),
        );
      } else if (v.encryption === 'luks') {
        out.push(
          finding(META, {
            result: 'warn',
            severity: 'warning',
            title: `Volume ${name(v)} is encrypted with LUKS`,
            explanation:
              'The captured image contains the LUKS container. Unlocking on the Hyper-V VM needs the passphrase or a key file; ' +
              'TPM- or network-bound unlock (Clevis/Tang, systemd-cryptenroll) will not carry over. The platform never unlocks ' +
              'or changes encryption on the source.',
            evidence,
            correctiveActions: [
              `Make sure a LUKS passphrase or key file for ${name(v)} is available to the operator for the first boot of the VM.`,
              'If the volume is unlocked automatically by TPM or Clevis/Tang, plan to re-bind the unlock method on the converted copy.',
              'Capture the volume while it is unlocked and mounted only if the chosen capture method copies the decrypted block device on purpose; record that decision in the plan.',
            ],
            ref: v.id,
          }),
        );
      } else if (v.encryption === 'unknown') {
        out.push(
          finding(META, {
            result: 'unknown',
            severity: 'warning',
            title: `Could not tell whether volume ${name(v)} is encrypted`,
            explanation:
              'Discovery could not read the encryption status of this volume (BitLocker/LUKS). Encrypted volumes need operator ' +
              'preparation before capture, so this must be confirmed.',
            evidence,
            correctiveActions: [
              inv.os.family === 'windows'
                ? 'Re-run discovery with local administrator rights (Get-BitLockerVolume needs elevation), or check with "manage-bde -status".'
                : 'Re-run discovery with useSudo enabled and "sudo -n cryptsetup status" allowed, or check with "lsblk -f".',
            ],
            ref: v.id,
          }),
        );
      }
    }
    return out;
  },
};
