import type {
  DiscoveryErrorType,
  DiscoveryRunStatus,
  DiscoveryRunTrigger,
  HyperVConnectionStatus,
  HyperVDiscoveryResultV1,
  HyperVGeneration,
  HyperVHostCapabilities,
  HyperVHostRole,
  HyperVHostStorageLocation,
  HyperVReplicationState,
  HyperVSwitchInventoryV1,
  HyperVVMState,
  HyperVVmDiskInventoryV1,
  HyperVVmFirmwareV1,
  HyperVVmNicInventoryV1,
} from '@pwt-ms/types';
import { api } from '@/lib/api-client';

/**
 * Hyper-V inventory API (`/migration-center/hyperv-inventory`,
 * IMPLEMENTATION_PLAN §4 + §4a, ADR-010/012).
 *
 * Response shapes follow the frozen §4a database contract (camelCase columns);
 * value types come from `@pwt-ms/types`. Dates arrive as ISO strings. Values the
 * backend could not collect are `null` and must be shown as unknown, never 0.
 */

export type WinRmScheme = 'https' | 'http';
export type HyperVVmPresence = 'present' | 'missing';
export type VmPresenceFilter = HyperVVmPresence | 'all';

export interface HyperVHostRecord {
  id: string;
  migrationProjectId: string;
  // Registration
  address: string;
  role: HyperVHostRole;
  credentialId: string | null;
  winrmScheme: WinRmScheme;
  winrmPort: number;
  verifyCert: boolean;
  // Status
  connectionStatus: HyperVConnectionStatus;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorType: DiscoveryErrorType | null;
  lastErrorMessage: string | null;
  lastRunId: string | null;
  capabilities: Partial<HyperVHostCapabilities>;
  // Inventory (null until a successful discovery)
  hostname: string | null;
  ipAddress?: string | null;
  fqdn: string | null;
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
  clusterName?: string | null;
  /** Holds `HyperVHostStorageLocation[]` (§4a keeps the column name). */
  storagePools: HyperVHostStorageLocation[] | null;
  /** Present VMs of this host, computed from `hyperv_vms` (§4a response decisions). */
  vmCount: number;
  /** Present VMs in state `running`. */
  runningVmCount: number;
  discoveredAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RegisterHostRequest {
  migrationProjectId: string;
  address: string;
  role: HyperVHostRole;
  credentialId: string;
  winrmScheme: WinRmScheme;
  winrmPort: number;
  verifyCert: boolean;
}

export type UpdateHostRequest = Partial<Omit<RegisterHostRequest, 'migrationProjectId'>>;

export interface TestConnectionResult {
  ok: boolean;
  errorType?: DiscoveryErrorType;
  message?: string;
}

export interface DiscoverResponse {
  runId: string;
}

export type DiscoveryWarning = HyperVDiscoveryResultV1['warnings'][number];

export interface HyperVDiscoveryRun {
  id: string;
  migrationProjectId: string;
  hostId: string;
  trigger: DiscoveryRunTrigger;
  status: DiscoveryRunStatus;
  actorId: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorType: DiscoveryErrorType | null;
  errorMessage: string | null;
  scriptVersion: string | null;
  schemaVersion: number | null;
  rawOutputSha256: string | null;
  vmCount: number | null;
  warnings: DiscoveryWarning[];
}

export interface HyperVSwitchRecord extends HyperVSwitchInventoryV1 {
  id: string;
  hostId: string;
  lastRunId: string | null;
}

export interface HyperVVmDiskRecord extends HyperVVmDiskInventoryV1 {
  id: string;
  vmId: string;
}

export interface HyperVVmNicRecord extends HyperVVmNicInventoryV1 {
  id: string;
  vmId: string;
}

export interface HyperVVmRecord {
  id: string;
  migrationProjectId: string;
  hostId: string;
  /** Hyper-V VMId GUID. */
  vmId: string;
  vmName: string;
  generation: HyperVGeneration;
  state: HyperVVMState;
  presence: HyperVVmPresence;
  lastSeenAt: string | null;
  lastRunId: string | null;
  firmware: Partial<HyperVVmFirmwareV1>;
  configurationVersion: string | null;
  cpuCount: number | null;
  processorCompatibilityMode: boolean | null;
  dynamicMemoryEnabled: boolean | null;
  memoryAssignedGb: number | null;
  memoryStartupGb: number | null;
  memoryDemandGb?: number | null;
  /** Column name kept by §4a; maps to `memoryMinimumGb`. */
  memoryDynamicMin?: number | null;
  /** Column name kept by §4a; maps to `memoryMaximumGb`. */
  memoryDynamicMax?: number | null;
  uptime?: number | null;
  integrationServicesVersion?: string | null;
  checkpointCount: number | null;
  replicationState: HyperVReplicationState;
  replicationHealth?: string | null;
  isClustered: boolean | null;
  guestOsName: string | null;
  guestOsVersion?: string | null;
  /** Number of attached disks (list and detail). */
  diskCount: number;
  /** Sum of the disks' virtual sizes; null as soon as any disk size is unknown (never 0 for unknown). */
  totalDiskVirtualGb: number | null;
  discoveredAt?: string | null;
}

/** `GET /vms/:id`; list items carry no `disks[]`/`nics[]`. */
export interface HyperVVmDetail extends HyperVVmRecord {
  disks: HyperVVmDiskRecord[];
  nics: HyperVVmNicRecord[];
}

export const HYPERV_BASE = '/migration-center/hyperv-inventory';

const id = (value: string) => encodeURIComponent(value);

function withQuery(path: string, params: Record<string, string | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export const hypervPaths = {
  hosts: (migrationProjectId: string) => withQuery(`${HYPERV_BASE}/hosts`, { migrationProjectId }),
  host: (hostId: string) => `${HYPERV_BASE}/hosts/${id(hostId)}`,
  testConnection: (hostId: string) => `${HYPERV_BASE}/hosts/${id(hostId)}/test-connection`,
  discover: (hostId: string) => `${HYPERV_BASE}/hosts/${id(hostId)}/discover`,
  hostRuns: (hostId: string) => `${HYPERV_BASE}/hosts/${id(hostId)}/runs`,
  hostSwitches: (hostId: string) => `${HYPERV_BASE}/hosts/${id(hostId)}/switches`,
  run: (runId: string) => `${HYPERV_BASE}/runs/${id(runId)}`,
  vms: (query: VmListQuery) =>
    withQuery(`${HYPERV_BASE}/vms`, {
      hostId: query.hostId,
      // hostId already scopes to one project; only send the project when no host is chosen.
      migrationProjectId: query.hostId ? undefined : query.migrationProjectId,
      presence: query.presence,
    }),
  vm: (vmId: string) => `${HYPERV_BASE}/vms/${id(vmId)}`,
};

export interface VmListQuery {
  migrationProjectId?: string;
  hostId?: string;
  presence?: VmPresenceFilter;
}

export const listHosts = (migrationProjectId: string) =>
  api.get<HyperVHostRecord[]>(hypervPaths.hosts(migrationProjectId));

export const getHost = (hostId: string) => api.get<HyperVHostRecord>(hypervPaths.host(hostId));

export function buildRegisterHostBody(input: RegisterHostRequest): RegisterHostRequest {
  return {
    migrationProjectId: input.migrationProjectId,
    address: input.address.trim(),
    role: input.role,
    credentialId: input.credentialId,
    winrmScheme: input.winrmScheme,
    winrmPort: input.winrmPort,
    verifyCert: input.verifyCert,
  };
}

export const registerHost = (input: RegisterHostRequest) =>
  api.post<HyperVHostRecord>(`${HYPERV_BASE}/hosts`, buildRegisterHostBody(input));

export const updateHost = (hostId: string, patch: UpdateHostRequest) =>
  api.patch<HyperVHostRecord>(hypervPaths.host(hostId), patch);

/** Removes only the inventory record; nothing on the host is touched (§4). */
export const deleteHost = (hostId: string) => api.delete<void>(hypervPaths.host(hostId));

/** Synchronous (server timeout 30 s); records a `test-connection` run (§4a). */
export const testHostConnection = (hostId: string) =>
  api.post<TestConnectionResult>(hypervPaths.testConnection(hostId), {});

export const discoverHost = (hostId: string) => api.post<DiscoverResponse>(hypervPaths.discover(hostId), {});

export const listHostRuns = (hostId: string) => api.get<HyperVDiscoveryRun[]>(hypervPaths.hostRuns(hostId));

export const getRun = (runId: string) => api.get<HyperVDiscoveryRun>(hypervPaths.run(runId));

export const listHostSwitches = (hostId: string) =>
  api.get<HyperVSwitchRecord[]>(hypervPaths.hostSwitches(hostId));

export const listVms = (query: VmListQuery) => api.get<HyperVVmRecord[]>(hypervPaths.vms(query));

export const getVm = (vmId: string) => api.get<HyperVVmDetail>(hypervPaths.vm(vmId));

/** TanStack Query keys, shared so mutations can invalidate precisely. */
export const hypervKeys = {
  all: ['hyperv'] as const,
  hosts: (projectId: string) => ['hyperv', 'hosts', projectId] as const,
  host: (hostId: string) => ['hyperv', 'host', hostId] as const,
  hostRuns: (hostId: string) => ['hyperv', 'host', hostId, 'runs'] as const,
  hostSwitches: (hostId: string) => ['hyperv', 'host', hostId, 'switches'] as const,
  run: (runId: string) => ['hyperv', 'run', runId] as const,
  vms: (query: VmListQuery) => ['hyperv', 'vms', query] as const,
  vm: (vmId: string) => ['hyperv', 'vm', vmId] as const,
};
