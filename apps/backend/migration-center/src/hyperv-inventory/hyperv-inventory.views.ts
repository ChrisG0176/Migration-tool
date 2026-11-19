// ProWinTech Migration Suite — migration-center — Hyper-V inventory response shapes (M1-06)
//
// Explicit allow-lists: entity relations (e.g. the credential) and future columns never leak
// into a response. Postgres returns DECIMAL/BIGINT as strings; they are converted to numbers here.
import type {
  DiscoveryErrorType, DiscoveryRunStatus, DiscoveryRunTrigger, HyperVConnectionStatus,
  HyperVDiscoveryResultV1, HyperVHostCapabilities, HyperVHostRole, HyperVHostStorageLocation,
  HyperVReplicationState, HyperVVMState, HyperVVmFirmwareV1, HyperVVmDiskInventoryV1, HyperVVmNicInventoryV1,
} from '@pwt-ms/types';
import type { HyperVHostEntity } from './entities/hyperv-host.entity';
import type { HyperVVMEntity, HyperVVmPresence } from './entities/hyperv-vm.entity';
import type { HyperVSwitchEntity } from './entities/hyperv-switch.entity';
import type { HyperVVmDiskEntity } from './entities/hyperv-vm-disk.entity';
import type { HyperVVmNicEntity } from './entities/hyperv-vm-nic.entity';
import type { HyperVDiscoveryRunEntity } from './entities/hyperv-discovery-run.entity';

/** DECIMAL / BIGINT columns arrive as strings from pg; null/undefined stay null. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export interface HyperVHostView {
  id: string;
  migrationProjectId: string;
  address: string;
  role: HyperVHostRole;
  credentialId: string | null;
  winrmScheme: 'https' | 'http';
  winrmPort: number;
  verifyCert: boolean;
  connectionStatus: HyperVConnectionStatus;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastErrorType: DiscoveryErrorType | null;
  lastErrorMessage: string | null;
  lastRunId: string | null;
  capabilities: Partial<HyperVHostCapabilities>;
  hostname: string | null;
  fqdn: string | null;
  ipAddress: string | null;
  osVersion: string | null;
  osBuild: string | null;
  cpuModel: string | null;
  cpuSockets: number | null;
  cpuCoresPerSocket: number | null;
  cpuLogicalProcessors: number | null;
  totalRamGb: number | null;
  freeRamGb: number | null;
  numaNodes: number | null;
  hypervVersion: string | null;
  clusterName: string | null;
  storagePools: HyperVHostStorageLocation[];
  /** Legacy columns (last discovery's totals); prefer vmCount / runningVmCount. */
  totalVMs: number;
  runningVMs: number;
  /** VMs of this host with presence='present', computed from hyperv_vms. */
  vmCount: number;
  /** Present VMs in state 'running', computed from hyperv_vms. */
  runningVmCount: number;
  discoveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface HostVmCounts {
  vmCount: number;
  runningVmCount: number;
}

export function toHostView(h: HyperVHostEntity, counts: HostVmCounts): HyperVHostView {
  return {
    id: h.id,
    migrationProjectId: h.migrationProjectId,
    address: h.address,
    role: h.role,
    credentialId: h.credentialId ?? null,
    winrmScheme: h.winrmScheme,
    winrmPort: h.winrmPort,
    verifyCert: h.verifyCert,
    connectionStatus: h.connectionStatus,
    lastAttemptAt: h.lastAttemptAt ?? null,
    lastSuccessAt: h.lastSuccessAt ?? null,
    lastErrorType: h.lastErrorType ?? null,
    lastErrorMessage: h.lastErrorMessage ?? null,
    lastRunId: h.lastRunId ?? null,
    capabilities: h.capabilities ?? {},
    hostname: h.hostname ?? null,
    fqdn: h.fqdn ?? null,
    ipAddress: h.ipAddress ?? null,
    osVersion: h.osVersion ?? null,
    osBuild: h.osBuild ?? null,
    cpuModel: h.cpuModel ?? null,
    cpuSockets: h.cpuSockets ?? null,
    cpuCoresPerSocket: h.cpuCoresPerSocket ?? null,
    cpuLogicalProcessors: h.cpuLogicalProcessors ?? null,
    totalRamGb: num(h.totalRamGb),
    freeRamGb: num(h.freeRamGb),
    numaNodes: h.numaNodes ?? null,
    hypervVersion: h.hypervVersion ?? null,
    clusterName: h.clusterName ?? null,
    storagePools: (h.storagePools ?? []).map((s) => ({ ...s, totalGb: num(s.totalGb), freeGb: num(s.freeGb) })),
    totalVMs: h.totalVMs ?? 0,
    runningVMs: h.runningVMs ?? 0,
    vmCount: counts.vmCount,
    runningVmCount: counts.runningVmCount,
    discoveredAt: (h.discoveredAt as Date | null | undefined) ?? null,
    createdAt: h.createdAt,
    updatedAt: h.updatedAt,
  };
}

export interface HyperVSwitchView {
  id: string;
  hostId: string;
  name: string;
  switchType: string;
  netAdapterDescription: string | null;
  allowManagementOs: boolean | null;
  bandwidthReservationMode: string | null;
  lastRunId: string | null;
}

export function toSwitchView(s: HyperVSwitchEntity): HyperVSwitchView {
  return {
    id: s.id,
    hostId: s.hostId,
    name: s.name,
    switchType: s.switchType,
    netAdapterDescription: s.netAdapterDescription ?? null,
    allowManagementOs: s.allowManagementOs ?? null,
    bandwidthReservationMode: s.bandwidthReservationMode ?? null,
    lastRunId: s.lastRunId ?? null,
  };
}

export type HyperVVmDiskView = HyperVVmDiskInventoryV1 & { id: string };
export type HyperVVmNicView = HyperVVmNicInventoryV1 & { id: string };

export function toDiskView(d: HyperVVmDiskEntity): HyperVVmDiskView {
  return {
    id: d.id,
    controllerType: d.controllerType,
    controllerNumber: d.controllerNumber,
    controllerLocation: d.controllerLocation,
    path: d.path ?? null,
    isPassThrough: d.isPassThrough,
    format: d.format,
    vhdType: d.vhdType,
    virtualSizeGb: num(d.virtualSizeGb),
    fileSizeGb: num(d.fileSizeGb),
    parentPath: d.parentPath ?? null,
  };
}

export function toNicView(n: HyperVVmNicEntity): HyperVVmNicView {
  return {
    id: n.id,
    name: n.name,
    switchName: n.switchName ?? null,
    macAddress: n.macAddress ?? null,
    isStaticMac: n.isStaticMac ?? null,
    vlanMode: n.vlanMode ?? null,
    vlanId: n.vlanId ?? null,
    ipAddresses: n.ipAddresses ?? [],
  };
}

export interface HyperVVmView {
  id: string;
  migrationProjectId: string;
  hostId: string;
  vmId: string;
  vmName: string;
  generation: string;
  state: HyperVVMState;
  presence: HyperVVmPresence;
  lastSeenAt: Date | null;
  lastRunId: string | null;
  firmware: Partial<HyperVVmFirmwareV1>;
  configurationVersion: string | null;
  cpuCount: number;
  processorCompatibilityMode: boolean | null;
  dynamicMemoryEnabled: boolean | null;
  memoryAssignedGb: number | null;
  memoryStartupGb: number | null;
  memoryDemandGb: number | null;
  memoryMinimumGb: number | null;
  memoryMaximumGb: number | null;
  uptimeSeconds: number | null;
  integrationServicesVersion: string | null;
  checkpointCount: number | null;
  replicationState: HyperVReplicationState;
  replicationHealth: string | null;
  isClustered: boolean | null;
  guestOsName: string | null;
  guestOsVersion: string | null;
  ipAddresses: string[];
  discoveredAt: Date;
  updatedAt: Date;
}

/** GET /vms list item: no disks[]/nics[], but disk aggregates. */
export interface HyperVVmListItemView extends HyperVVmView {
  diskCount: number;
  /** Sum of the disks' virtualSizeGb; null if any disk's size is unknown. 0 with no disks. */
  totalDiskVirtualGb: number | null;
}

export function diskAggregates(disks: Pick<HyperVVmDiskEntity, 'virtualSizeGb'>[]): { diskCount: number; totalDiskVirtualGb: number | null } {
  let total: number | null = 0;
  for (const d of disks) {
    const size = num(d.virtualSizeGb);
    total = total === null || size === null ? null : total + size;
  }
  return { diskCount: disks.length, totalDiskVirtualGb: total === null ? null : Math.round(total * 100) / 100 };
}

export interface HyperVVmDetailView extends HyperVVmView {
  disks: HyperVVmDiskView[];
  nics: HyperVVmNicView[];
}

export function toVmView(v: HyperVVMEntity): HyperVVmView {
  return {
    id: v.id,
    migrationProjectId: v.migrationProjectId,
    hostId: v.hostId,
    vmId: v.vmId,
    vmName: v.vmName,
    generation: v.generation,
    state: v.state,
    presence: v.presence,
    lastSeenAt: v.lastSeenAt ?? null,
    lastRunId: v.lastRunId ?? null,
    firmware: v.firmware ?? {},
    configurationVersion: v.configurationVersion ?? null,
    cpuCount: v.cpuCount,
    processorCompatibilityMode: v.processorCompatibilityMode ?? null,
    dynamicMemoryEnabled: v.dynamicMemoryEnabled ?? null,
    memoryAssignedGb: num(v.memoryAssignedGb),
    memoryStartupGb: num(v.memoryStartupGb),
    memoryDemandGb: num(v.memoryDemandGb),
    memoryMinimumGb: num(v.memoryDynamicMin),
    memoryMaximumGb: num(v.memoryDynamicMax),
    uptimeSeconds: num(v.uptime),
    integrationServicesVersion: v.integrationServicesVersion ?? null,
    checkpointCount: num(v.checkpointCount),
    replicationState: v.replicationState,
    replicationHealth: v.replicationHealth ?? null,
    isClustered: v.isClustered ?? null,
    guestOsName: v.guestOsName ?? null,
    guestOsVersion: v.guestOsVersion ?? null,
    ipAddresses: v.ipAddresses ?? [],
    discoveredAt: v.discoveredAt,
    updatedAt: v.updatedAt,
  };
}

export interface HyperVDiscoveryRunView {
  id: string;
  migrationProjectId: string;
  hostId: string;
  trigger: DiscoveryRunTrigger;
  status: DiscoveryRunStatus;
  actorId: string | null;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** finishedAt − startedAt; null while not finished. */
  durationMs: number | null;
  /** startedAt − queuedAt; null while queued. */
  queueWaitMs: number | null;
  errorType: DiscoveryErrorType | null;
  errorMessage: string | null;
  scriptVersion: string | null;
  schemaVersion: number | null;
  rawOutputSha256: string | null;
  vmCount: number | null;
  warnings: HyperVDiscoveryResultV1['warnings'];
}

const ms = (a: Date | null | undefined, b: Date | null | undefined): number | null =>
  a && b ? new Date(b).getTime() - new Date(a).getTime() : null;

export function toRunView(r: HyperVDiscoveryRunEntity): HyperVDiscoveryRunView {
  return {
    id: r.id,
    migrationProjectId: r.migrationProjectId,
    hostId: r.hostId,
    trigger: r.trigger,
    status: r.status,
    actorId: r.actorId ?? null,
    queuedAt: r.queuedAt,
    startedAt: r.startedAt ?? null,
    finishedAt: r.finishedAt ?? null,
    durationMs: ms(r.startedAt, r.finishedAt),
    queueWaitMs: ms(r.queuedAt, r.startedAt),
    errorType: r.errorType ?? null,
    errorMessage: r.errorMessage ?? null,
    scriptVersion: r.scriptVersion ?? null,
    schemaVersion: r.schemaVersion ?? null,
    rawOutputSha256: r.rawOutputSha256 ?? null,
    vmCount: r.vmCount ?? null,
    warnings: r.warnings ?? [],
  };
}
