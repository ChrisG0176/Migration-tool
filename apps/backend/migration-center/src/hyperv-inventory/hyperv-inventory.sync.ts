// ProWinTech Migration Suite — migration-center — Hyper-V inventory sync (ADR-012, IMPLEMENTATION_PLAN §4a)
//
// applyDiscoveryResult() writes ONE successful discovery of ONE host. The caller runs it inside a
// single transaction, together with the run row update, so a failure part-way leaves the
// inventory exactly as it was. Identity is stable: switches by (hostId, name), VMs by
// (hostId, lower(vmId)); VMs that vanished are marked `missing`, never deleted.
import { isIP } from 'net';
import { In, type EntityManager } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { HyperVDiscoveryResultV1, HyperVVmInventoryV1 } from '@pwt-ms/types';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVSwitchEntity } from './entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from './entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from './entities/hyperv-vm-nic.entity';

export type DiscoveryWarning = HyperVDiscoveryResultV1['warnings'][number];

export interface SyncContext {
  host: HyperVHostEntity;
  runId: string;
  now: Date;
}

export interface SyncOutcome {
  vmCount: number;
  vmsInserted: number;
  vmsUpdated: number;
  vmsMarkedMissing: number;
  switchesUpserted: number;
  switchesDeleted: number;
  /** Problems found while persisting (added to the run's warnings → status partial). */
  persistWarnings: DiscoveryWarning[];
}

/** Columns of hyperv_vms written from one contract VM (identity columns excluded). */
function vmColumns(v: HyperVVmInventoryV1, ctx: SyncContext): QueryDeepPartialEntity<HyperVVMEntity> {
  return {
    vmName: v.vmName,
    tenantId: ctx.host.tenantId,
    generation: v.firmware.generation === 1 ? 'gen1' : 'gen2',
    // Always written explicitly: the DB defaults ('stopped' / 'not-replicating') would invent a value.
    state: v.state,
    replicationState: v.replicationState,
    replicationHealth: (v.replicationHealth ?? null) as string | undefined,
    presence: 'present',
    lastSeenAt: ctx.now,
    lastRunId: ctx.runId,
    firmware: v.firmware,
    configurationVersion: v.configurationVersion,
    cpuCount: v.cpuCount,
    processorCompatibilityMode: v.processorCompatibilityMode,
    dynamicMemoryEnabled: v.dynamicMemoryEnabled,
    memoryAssignedGb: v.memoryAssignedGb,
    memoryStartupGb: v.memoryStartupGb,
    memoryDemandGb: v.memoryDemandGb as number | undefined,
    memoryDynamicMin: v.memoryMinimumGb as number | undefined,
    memoryDynamicMax: v.memoryMaximumGb as number | undefined,
    uptime: v.uptimeSeconds as number | undefined,
    integrationServicesVersion: v.integrationServicesVersion as string | undefined,
    checkpointCount: v.checkpointCount,
    isClustered: v.isClustered,
    guestOsName: v.guestOsName,
    guestOsVersion: v.guestOsVersion as string | undefined,
    ipAddresses: [...new Set(v.nics.flatMap((n) => n.ipAddresses))],
  };
}

/**
 * Applies a successful discovery result. Must run inside the caller's transaction (`m`).
 * Does not touch the run row; the caller updates it in the same transaction.
 */
export async function applyDiscoveryResult(
  m: EntityManager,
  ctx: SyncContext,
  result: HyperVDiscoveryResultV1,
): Promise<SyncOutcome> {
  const { host, runId, now } = ctx;
  const persistWarnings: DiscoveryWarning[] = [];
  const inv = result.host;

  // ── 1. Host inventory, capabilities, storage, status ───────────────────────
  await m.update(HyperVHostEntity, { id: host.id }, {
    hostname: inv.hostname,
    fqdn: inv.fqdn,
    ipAddress: isIP(host.address) ? host.address : host.ipAddress,
    osVersion: inv.osCaption,
    osBuild: inv.osBuild,
    cpuModel: inv.cpuModel,
    cpuSockets: inv.cpuSockets,
    cpuCoresPerSocket: inv.cpuCoresPerSocket,
    cpuLogicalProcessors: inv.cpuLogicalProcessors,
    totalRamGb: inv.totalRamGb,
    freeRamGb: inv.freeRamGb,
    numaNodes: inv.numaNodes,
    hypervVersion: inv.hypervVersion,
    clusterName: (inv.clusterName ?? null) as string | undefined,
    capabilities: inv.capabilities,
    storagePools: inv.storage,
    totalVMs: result.vms.length,
    runningVMs: result.vms.filter((v) => v.state === 'running').length,
    discoveredAt: now,
    lastSuccessAt: now,
    lastAttemptAt: now,
    connectionStatus: 'ok',
    lastErrorType: null,
    lastErrorMessage: null,
    lastRunId: runId,
  });

  // ── 2. Switches: upsert by (hostId, name), delete vanished ─────────────────
  const existingSwitches = await m.find(HyperVSwitchEntity, { where: { hostId: host.id } });
  const switchByName = new Map(existingSwitches.map((s) => [s.name, s]));
  const seenSwitchNames = new Set<string>();
  for (const s of result.switches) {
    if (seenSwitchNames.has(s.name)) {
      persistWarnings.push({ scope: 'switch', ref: s.name, message: `duplicate switch name '${s.name}' in discovery output; first one kept` });
      continue;
    }
    seenSwitchNames.add(s.name);
    const cols = {
      tenantId: host.tenantId,
      switchType: s.switchType,
      netAdapterDescription: s.netAdapterDescription,
      allowManagementOs: s.allowManagementOs,
      bandwidthReservationMode: s.bandwidthReservationMode,
      lastRunId: runId,
    };
    const existing = switchByName.get(s.name);
    if (existing) await m.update(HyperVSwitchEntity, { id: existing.id }, cols);
    else await m.insert(HyperVSwitchEntity, { hostId: host.id, name: s.name, ...cols });
  }
  const vanishedSwitchIds = existingSwitches.filter((s) => !seenSwitchNames.has(s.name)).map((s) => s.id);
  if (vanishedSwitchIds.length) await m.delete(HyperVSwitchEntity, { id: In(vanishedSwitchIds) });

  // ── 3. VMs: upsert by (hostId, lower(vmId)) ────────────────────────────────
  const existingVms = await m.find(HyperVVMEntity, { where: { hostId: host.id } });
  const vmByGuid = new Map(existingVms.map((v) => [v.vmId.toLowerCase(), v]));
  const seenGuids = new Set<string>();
  let vmsInserted = 0;
  let vmsUpdated = 0;
  const touchedVmRowIds: string[] = [];
  const children: { rowId: string; vm: HyperVVmInventoryV1 }[] = [];

  for (const v of result.vms) {
    const guid = v.vmId.toLowerCase();
    if (seenGuids.has(guid)) {
      persistWarnings.push({ scope: 'vm', ref: guid, message: `${v.vmName}: duplicate VMId in discovery output; first one kept` });
      continue;
    }
    seenGuids.add(guid);
    const cols = vmColumns(v, ctx);
    const existing = vmByGuid.get(guid);
    let rowId: string;
    if (existing) {
      // vmId is rewritten lower-case (rows from before M1 may carry upper-case GUIDs).
      await m.update(HyperVVMEntity, { id: existing.id }, { ...cols, vmId: guid, migrationProjectId: host.migrationProjectId, tenantId: host.tenantId });
      rowId = existing.id;
      vmsUpdated++;
    } else {
      const ins = await m.insert(HyperVVMEntity, {
        ...cols, vmId: guid, hostId: host.id, migrationProjectId: host.migrationProjectId, tenantId: host.tenantId, discoveredAt: now,
      });
      rowId = String((ins.identifiers[0] as { id: string }).id);
      vmsInserted++;
    }
    touchedVmRowIds.push(rowId);
    children.push({ rowId, vm: v });
  }

  // ── 4. Replace disks and NICs of every VM in the result ────────────────────
  if (touchedVmRowIds.length) {
    await m.delete(HyperVVmDiskEntity, { vmId: In(touchedVmRowIds) });
    await m.delete(HyperVVmNicEntity, { vmId: In(touchedVmRowIds) });
  }
  const disks = children.flatMap(({ rowId, vm }) => vm.disks.map((d) => ({ ...d, vmId: rowId, tenantId: host.tenantId })));
  const nics = children.flatMap(({ rowId, vm }) => vm.nics.map((n) => ({ ...n, vmId: rowId, tenantId: host.tenantId, ipAddresses: n.ipAddresses })));
  if (disks.length) await m.insert(HyperVVmDiskEntity, disks);
  if (nics.length) await m.insert(HyperVVmNicEntity, nics);

  // ── 5. VMs of this host not in the result → missing (never deleted) ────────
  const missingIds = existingVms
    .filter((v) => !seenGuids.has(v.vmId.toLowerCase()) && v.presence !== 'missing')
    .map((v) => v.id);
  if (missingIds.length) {
    await m.update(HyperVVMEntity, { id: In(missingIds) }, { presence: 'missing', lastRunId: runId });
  }

  return {
    vmCount: seenGuids.size,
    vmsInserted,
    vmsUpdated,
    vmsMarkedMissing: missingIds.length,
    switchesUpserted: seenSwitchNames.size,
    switchesDeleted: vanishedSwitchIds.length,
    persistWarnings,
  };
}
