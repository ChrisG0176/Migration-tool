import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.linux.hyperv-drivers', version: 1 } as const;
const REQUIRED = ['hv_vmbus', 'hv_storvsc', 'hv_netvsc'];

export const targetLinuxDriversRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    if (input.source.os.family !== 'linux') return [];
    const support = input.source.hypervGuestSupport;
    if (!support) return [unknown(META, 'Linux Hyper-V driver support is unknown', 'The source did not report available or loaded Hyper-V guest drivers.', { requiredModules: REQUIRED, hypervGuestSupport: null })];
    const available = new Set(support.modulesAvailable);
    const loaded = new Set(support.modulesLoaded);
    const missing = REQUIRED.filter((module) => !available.has(module));
    if (missing.length > 0) return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Linux source is missing Hyper-V storage or network drivers',
      explanation: `Required modules are unavailable: ${missing.join(', ')}.`,
      evidence: { requiredModules: REQUIRED, availableModules: support.modulesAvailable, missingModules: missing },
      correctiveActions: ['Install or build the missing Hyper-V guest modules in the converted copy and rebuild its initramfs before boot.'], ref: null,
    })];
    const notLoaded = REQUIRED.filter((module) => !loaded.has(module));
    if (notLoaded.length === 0) return [];
    return [finding(META, {
      result: 'warn', severity: 'warning', title: 'Linux Hyper-V drivers are available but not loaded',
      explanation: `The source reports available modules that are not currently loaded: ${notLoaded.join(', ')}.`,
      evidence: { requiredModules: REQUIRED, loadedModules: support.modulesLoaded, notLoadedModules: notLoaded },
      correctiveActions: ['Ensure the modules are included in the target initramfs and verify them after the first isolated boot.'], ref: null,
    })];
  },
};
