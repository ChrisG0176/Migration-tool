import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.guest.capability', version: 1 } as const;

/** Checks explicit target-host guest capability evidence and fails closed when absent. */
export const targetGuestCapabilityRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const matrix = input.target.capabilities.supportedGuestOs;
    if (matrix === undefined || matrix === null) {
      return [unknown(META, 'Target guest capability is unknown', 'The target host did not provide an explicit supported-guest capability matrix.', { sourceFamily: input.source.os.family, sourceDistributionId: input.source.os.distributionId, supportedGuestOs: null })];
    }

    const sourceFamily = input.source.os.family;
    const sourceDistributionId = input.source.os.distributionId?.toLowerCase() ?? null;
    const familyEntry = matrix.find((entry) => entry.family === sourceFamily);
    const distributionAllowed = familyEntry && (familyEntry.distributionIds === undefined || familyEntry.distributionIds === null
      || (sourceDistributionId !== null && familyEntry.distributionIds.map((id) => id.toLowerCase()).includes(sourceDistributionId)));

    if (distributionAllowed) return [];
    if (familyEntry && sourceFamily === 'linux' && sourceDistributionId === null && familyEntry.distributionIds && familyEntry.distributionIds.length > 0) {
      return [unknown(META, 'Target Linux guest capability is unknown', 'The target matrix restricts Linux distributions, but the source distribution was not identified.', { sourceFamily, sourceDistributionId, supportedGuestOs: matrix })];
    }
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Target host does not support the source guest operating system',
      explanation: 'The explicit target-host guest capability matrix does not include the source operating-system family or distribution.',
      evidence: { sourceFamily, sourceDistributionId, supportedGuestOs: matrix },
      correctiveActions: ['Select a target host with an explicit compatible guest capability, or obtain an approved compatibility assessment before execution.'], ref: null,
    })];
  },
};
