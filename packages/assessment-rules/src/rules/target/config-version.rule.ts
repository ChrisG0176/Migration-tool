import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.vm.config-version', version: 1 } as const;

export const targetConfigVersionRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const requested = input.requestedVmConfigVersion;
    if (requested === undefined || requested === null) return [];
    const supported = input.target.capabilities.supportedVmConfigVersions;
    if (!supported || supported.length === 0) return [unknown(META, 'VM configuration version is unknown', 'The target did not report supported VM configuration versions.', { requestedVersion: requested, supportedVersions: supported ?? null })];
    if (supported.includes(requested)) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Target does not support the requested VM configuration version',
      explanation: `The requested configuration version ${requested} is not reported by the target host.`,
      evidence: { requestedVersion: requested, supportedVersions: supported },
      correctiveActions: ['Select a configuration version supported by the target host and verify feature compatibility before execution.'], ref: null,
    })];
  },
};
