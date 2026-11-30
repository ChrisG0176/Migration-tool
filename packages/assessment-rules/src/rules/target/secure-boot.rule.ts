import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.boot.secure-boot', version: 1 } as const;

export const targetSecureBootRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    if (input.requestedSecureBoot !== true) return [];
    if (input.requestedGeneration !== 2) return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Secure Boot requires a Gen 2 VM',
      explanation: 'Hyper-V Secure Boot is only available for Gen 2 virtual machines.',
      evidence: { requestedGeneration: input.requestedGeneration, requestedSecureBoot: true },
      correctiveActions: ['Select Gen 2 and confirm the guest supports UEFI Secure Boot.'], ref: null,
    })];
    if (input.source.firmware.secureBootEnabled === null) return [unknown(META, 'Secure Boot compatibility is unknown', 'The source firmware did not report whether Secure Boot is enabled.', { requestedSecureBoot: true, sourceSecureBootEnabled: null })];
    if (input.source.os.family === 'linux' && input.requestedSecureBootTemplate !== 'MicrosoftUEFICertificateAuthority') return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Linux Secure Boot template is not approved',
      explanation: 'Linux Gen 2 guests require the Microsoft UEFI CA template in the first release.',
      evidence: { requestedSecureBootTemplate: input.requestedSecureBootTemplate ?? null, requiredTemplate: 'MicrosoftUEFICertificateAuthority' },
      correctiveActions: ['Use the MicrosoftUEFICertificateAuthority template or disable Secure Boot with an approved waiver.'], ref: null,
    })];
    return [];
  },
};
