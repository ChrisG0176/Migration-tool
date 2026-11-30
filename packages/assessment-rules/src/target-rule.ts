import type { AssessmentFindingV1, HyperVHostInventoryV1, PhysicalDiscoveryResultV1 } from '@pwt-ms/types';

/** M3 target-aware input for a physical-to-Hyper-V preflight. */
export interface TargetAssessmentInput {
  source: PhysicalDiscoveryResultV1;
  target: HyperVHostInventoryV1;
  /** Optional target storage location selected by the operator. */
  targetStoragePath?: string | null;
  /** Percentage of additional storage reserved for growth; defaults to 20%. */
  storageGrowthHeadroomPercent?: number | null;
  /** Optional requested VM shape; defaults to discovered source resources. */
  requestedVcpu?: number | null;
  requestedMemoryGb?: number | null;
  /** Requested target VM generation; required to evaluate BIOS/UEFI compatibility. */
  requestedGeneration?: 1 | 2 | null;
  requestedSecureBoot?: boolean | null;
  requestedSecureBootTemplate?: string | null;
  requestedVmConfigVersion?: string | null;
  /** Source NIC name → target Hyper-V switch name; absent entries are unknown. */
  networkMappings?: Record<string, string | null>;
  targetSwitchNames?: string[];
}

export interface TargetRule {
  id: string;
  version: number;
  appliesTo: 'physical-to-hyperv';
  evaluate(input: TargetAssessmentInput): AssessmentFindingV1[];
}
