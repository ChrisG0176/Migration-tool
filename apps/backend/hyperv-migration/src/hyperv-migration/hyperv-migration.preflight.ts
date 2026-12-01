import type { HyperVMigrationMethod, NetworkMapping, StorageMapping } from '@pwt-ms/types';
import { assessHyperVVmDisks } from '@pwt-ms/assessment-rules';
import type { HyperVInventorySnapshot } from './hyperv-inventory-snapshot';

export type PreflightResult = 'pass' | 'fail' | 'unknown';

export interface PreflightCheck {
  id: string;
  result: PreflightResult;
  summary: string;
  evidence: Record<string, unknown>;
}

export interface PreflightInput {
  plan: {
    id: string;
    sourceHostId: string;
    targetHostId: string;
    vmIds: string[];
    method: HyperVMigrationMethod;
    storageMapping: StorageMapping[];
    networkMapping: NetworkMapping[];
  };
  sourceHost?: InventoryHostSnapshot;
  targetHost?: InventoryHostSnapshot;
  vms: InventoryVmSnapshot[];
  capabilityProbeRegistered?: boolean;
  /** Live, read-only host/Compare-VM evidence supplied by an injected probe. */
  capabilityProbe?: {
    result: PreflightResult;
    summary: string;
    evidence: Record<string, unknown>;
  };
  inventoryEvidence?: {
    approvedSnapshot: HyperVInventorySnapshot | null;
    currentFingerprint?: string;
    fresh: boolean;
  };
}

export interface InventoryHostSnapshot {
  capturedAt?: string | Date;
  host: {
    id: string;
    totalRamGb: number | null;
    freeRamGb: number | null;
    storagePools: Array<{ name?: string; path?: string; freeGb: number | null }>;
  };
  switches: Array<{ name: string }>;
}

export interface InventoryVmSnapshot {
  capturedAt?: string | Date;
  host: { id: string };
  vm: {
    id: string;
    hostId: string;
    presence: string;
    memoryAssignedGb: number | null;
    memoryStartupGb: number | null;
    disks: Array<{ virtualSizeGb: number | null; path?: string | null; format?: 'VHD' | 'VHDX' | 'VHDSet' | 'Unknown'; vhdType?: 'Fixed' | 'Dynamic' | 'Differencing' | 'Unknown'; isPassThrough?: boolean; parentPath?: string | null }>;
    nics: Array<{ switchName: string | null }>;
  };
}

export interface PreflightReport {
  planId: string;
  result: PreflightResult;
  generatedAt: string;
  checks: PreflightCheck[];
  strategy: StrategyEligibility;
}

/**
 * Strategy selection is deliberately derived from the complete preflight
 * report.  An executor must not infer eligibility from a subset of checks or
 * start a migration while live host capability evidence is still unknown.
 */
export interface StrategyEligibility {
  method: HyperVMigrationMethod;
  eligible: boolean;
  blockingCheckIds: string[];
}

function check(id: string, result: PreflightResult, summary: string, evidence: Record<string, unknown>): PreflightCheck {
  return { id, result, summary, evidence };
}

function aggregateDiskGb(vms: InventoryVmSnapshot[]): number | null {
  let total = 0;
  for (const vm of vms) {
    for (const disk of vm.vm.disks) {
      if (disk.virtualSizeGb === null || !Number.isFinite(disk.virtualSizeGb)) return null;
      total += disk.virtualSizeGb;
    }
  }
  return total;
}

export function evaluateHyperVPreflight(input: PreflightInput, now = new Date()): PreflightReport {
  const checks: PreflightCheck[] = [];
  const { plan, sourceHost, targetHost, vms } = input;
  const expectedVmIds = new Set(plan.vmIds);
  const presentVms = vms.filter((item) => expectedVmIds.has(item.vm.id) && item.vm.presence === 'present');

  checks.push(sourceHost && sourceHost.host.id === plan.sourceHostId
    ? check('source-host-present', 'pass', 'Source host snapshot matches the migration plan', { hostId: sourceHost.host.id })
    : check('source-host-present', 'fail', 'Source host snapshot is missing or does not match the migration plan', { expectedHostId: plan.sourceHostId }));
  checks.push(targetHost && targetHost.host.id === plan.targetHostId
    ? check('target-host-present', 'pass', 'Target host snapshot matches the migration plan', { hostId: targetHost.host.id })
    : check('target-host-present', 'fail', 'Target host snapshot is missing or does not match the migration plan', { expectedHostId: plan.targetHostId }));
  checks.push(presentVms.length === plan.vmIds.length
    ? check('source-vms-present', 'pass', 'Every planned VM is present in the inventory snapshot', { requested: plan.vmIds, found: presentVms.map((item) => item.vm.id) })
    : check('source-vms-present', 'fail', 'One or more planned VMs are absent from the inventory snapshot', { requested: plan.vmIds, found: presentVms.map((item) => item.vm.id) }));

  const memoryGb = presentVms.reduce((sum, item) => sum + (item.vm.memoryAssignedGb ?? item.vm.memoryStartupGb ?? 0), 0);
  const freeRamGb = targetHost?.host.freeRamGb ?? null;
  checks.push(freeRamGb === null
    ? check('target-memory-capacity', 'unknown', 'Target free RAM is not available in the inventory snapshot', { requiredRamGb: memoryGb })
    : check(freeRamGb >= memoryGb ? 'target-memory-capacity' : 'target-memory-capacity', freeRamGb >= memoryGb ? 'pass' : 'fail', freeRamGb >= memoryGb ? 'Target host has enough reported free RAM' : 'Target host does not have enough reported free RAM', { requiredRamGb: memoryGb, freeRamGb }));

  const diskGb = aggregateDiskGb(presentVms);
  const targetPoolNames = new Set((targetHost?.host.storagePools ?? []).flatMap((pool) => [pool.name, pool.path].filter((value): value is string => Boolean(value))));
  const mappedPools = plan.storageMapping.map((mapping) => mapping.targetStoragePool);
  const storageMappingKnown = mappedPools.length === 0 || mappedPools.every((pool) => targetPoolNames.has(pool));
  const freeStorageGb = (targetHost?.host.storagePools ?? []).filter((pool) => mappedPools.length === 0 || mappedPools.includes(pool.name ?? '') || mappedPools.includes(pool.path ?? '')).reduce((sum, pool) => sum + (pool.freeGb ?? 0), 0);
  checks.push(!storageMappingKnown
    ? check('storage-mapping', 'fail', 'A mapped target storage pool is absent from the target snapshot', { mappedPools, availablePools: [...targetPoolNames] })
    : diskGb === null || !targetHost
      ? check('storage-capacity', 'unknown', 'Storage capacity cannot be proven from the available evidence', { requiredDiskGb: diskGb })
      : check(freeStorageGb >= diskGb ? 'storage-capacity' : 'storage-capacity', freeStorageGb >= diskGb ? 'pass' : 'fail', freeStorageGb >= diskGb ? 'Target storage has enough reported free space' : 'Target storage does not have enough reported free space', { requiredDiskGb: diskGb, freeStorageGb }));

  const targetSwitches = new Set((targetHost?.switches ?? []).map((item) => item.name));
  const sourceSwitches = new Set(presentVms.flatMap((item) => item.vm.nics.map((nic) => nic.switchName).filter((value): value is string => Boolean(value))));
  const mappedNetworks = plan.networkMapping.map((mapping) => mapping.targetSwitch);
  const mappedSourceSwitches = new Set(plan.networkMapping.map((mapping) => mapping.sourceSwitch));
  const missingSourceSwitches = [...sourceSwitches].filter((name) => !mappedSourceSwitches.has(name));
  const duplicateSourceMappings = plan.networkMapping.filter((mapping, index, mappings) => mappings.findIndex((candidate) => candidate.sourceSwitch === mapping.sourceSwitch) !== index);
  checks.push(missingSourceSwitches.length > 0
    ? check('network-mapping', 'fail', 'A source VM switch has no target mapping', { missingSourceSwitches, sourceSwitches: [...sourceSwitches], mappings: plan.networkMapping })
    : duplicateSourceMappings.length > 0
      ? check('network-mapping', 'fail', 'A source switch has more than one target mapping', { duplicateSourceMappings })
      : mappedNetworks.every((name) => targetSwitches.has(name))
        ? check('network-mapping', 'pass', 'Every source switch is mapped to a target switch present in the target snapshot', { mappedNetworks, sourceSwitches: [...sourceSwitches] })
        : check('network-mapping', 'fail', 'A mapped target switch is absent from the target snapshot', { mappedNetworks, availableSwitches: [...targetSwitches], sourceSwitches: [...sourceSwitches] }));

  const diskFindings = assessHyperVVmDisks(presentVms.flatMap((item) => item.vm.disks.map((disk) => ({
    controllerType: 'SCSI' as const, controllerNumber: 0, controllerLocation: 0,
    path: disk.path ?? null, isPassThrough: disk.isPassThrough ?? false,
    format: disk.format ?? 'Unknown', vhdType: disk.vhdType ?? 'Unknown',
    virtualSizeGb: disk.virtualSizeGb, fileSizeGb: null, parentPath: disk.parentPath ?? null,
  }))));
  const diskFailure = diskFindings.find((item) => item.result === 'fail');
  const diskUnknown = diskFindings.find((item) => item.result === 'unknown');
  checks.push(diskFailure
    ? check('disk-format', 'fail', `${diskFailure.title}: ${diskFailure.explanation}`, { findings: diskFindings })
    : diskUnknown
      ? check('disk-format', 'unknown', `${diskUnknown.title}: ${diskUnknown.explanation}`, { findings: diskFindings })
      : check('disk-format', 'pass', 'All planned VM disks use formats supported by the initial V2V assessment', { diskCount: presentVms.reduce((count, item) => count + item.vm.disks.length, 0) }));

  checks.push(input.capabilityProbe
    ? check('host-capability-probe', input.capabilityProbe.result, input.capabilityProbe.summary, input.capabilityProbe.evidence)
    : input.capabilityProbeRegistered
      ? check('host-capability-probe', 'unknown', 'A capability probe is registered but has not produced live evidence', { method: plan.method })
      : check('host-capability-probe', 'unknown', 'Live Compare-VM and host capability evidence is not implemented', { method: plan.method, probeImplemented: false }));

  if (input.inventoryEvidence) {
    const { approvedSnapshot, currentFingerprint, fresh } = input.inventoryEvidence;
    checks.push(!approvedSnapshot
      ? check('inventory-snapshot', 'fail', 'The migration plan has no approved inventory snapshot', { snapshotPresent: false })
      : !fresh
        ? check('inventory-snapshot', 'fail', 'The approved inventory snapshot is missing, invalid, or stale', { snapshotPresent: true, fresh: false, approvedFingerprint: approvedSnapshot.fingerprint })
        : !currentFingerprint
          ? check('inventory-snapshot', 'unknown', 'Current inventory could not be fingerprinted for comparison', { approvedFingerprint: approvedSnapshot.fingerprint })
          : currentFingerprint !== approvedSnapshot.fingerprint
            ? check('inventory-snapshot', 'fail', 'Current inventory differs from the approved snapshot', { approvedFingerprint: approvedSnapshot.fingerprint, currentFingerprint })
            : check('inventory-snapshot', 'pass', 'Current inventory matches the approved snapshot', { approvedFingerprint: approvedSnapshot.fingerprint, currentFingerprint }));
  }

  const result: PreflightResult = checks.some((item) => item.result === 'fail') ? 'fail' : checks.some((item) => item.result === 'unknown') ? 'unknown' : 'pass';
  const blockingCheckIds = checks
    .filter((item) => item.result !== 'pass')
    .map((item) => item.id);
  return {
    planId: plan.id,
    result,
    generatedAt: now.toISOString(),
    checks,
    strategy: {
      method: plan.method,
      eligible: result === 'pass',
      blockingCheckIds,
    },
  };
}
