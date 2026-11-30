import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.network.mapping', version: 1 } as const;

export const targetNetworkMappingRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const nics = input.source.nics.filter((nic) => nic.connected !== false);
    const mappings = input.networkMappings;
    const switches = input.targetSwitchNames;
    if (nics.length === 0) return [];
    if (!mappings || !switches) return [unknown(META, 'Network mapping could not be assessed', 'Source NICs or target switch mappings were not supplied.', { sourceNicCount: nics.length, mappingProvided: !!mappings, targetSwitchesProvided: !!switches })];
    const missing = nics.filter((nic) => !mappings[nic.name]);
    const invalid = nics.filter((nic) => mappings[nic.name] && !switches.includes(mappings[nic.name]!));
    if (missing.length === 0 && invalid.length === 0) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Network mappings are incomplete or invalid',
      explanation: `${missing.length} source NIC(s) are unmapped and ${invalid.length} mapping(s) refer to a switch that is not present on the target.`,
      evidence: { missingNicNames: missing.map((x) => x.name), invalidMappings: invalid.map((x) => ({ nic: x.name, switch: mappings[x.name] })), targetSwitchNames: switches },
      correctiveActions: ['Map every connected source NIC to an existing target switch before migration.'], ref: null,
    })];
  },
};
