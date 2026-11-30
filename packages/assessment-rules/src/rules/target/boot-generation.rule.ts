import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.boot.generation', version: 1 } as const;

export const targetBootGenerationRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const requested = input.requestedGeneration;
    if (requested === undefined || requested === null) return [];
    const bootMode = input.source.firmware.bootMode;
    if (bootMode === 'unknown') return [unknown(META, 'VM generation could not be assessed', 'The source boot mode is unknown, so a compatible Hyper-V generation cannot be selected safely.', { requestedGeneration: requested, sourceBootMode: bootMode })];
    const expected = bootMode === 'uefi' ? 2 : 1;
    if (requested === expected) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Requested VM generation conflicts with source boot mode',
      explanation: `A ${bootMode.toUpperCase()} source requires Gen ${expected} for the first release, but Gen ${requested} was requested.`,
      evidence: { sourceBootMode: bootMode, expectedGeneration: expected, requestedGeneration: requested },
      correctiveActions: [`Select Hyper-V Gen ${expected} or provide an approved conversion plan for the source boot mode.`], ref: null,
    })];
  },
};
