// ProWinTech Migration Suite — migration-center — physical server response shapes (M2-05)
//
// Explicit allow-lists: entity relations (the credential) and future columns never leak into a
// response. Postgres returns DECIMAL as strings; they are converted to numbers here.
import type {
  AssessmentFindingV1, AssessmentSeverity, DiscoveryErrorType, DiscoveryRunStatus, DiscoveryRunTrigger,
  PhysicalBootMode, PhysicalConnectionStatus, PhysicalDiscoveryResultV1, PhysicalOsFamily, PhysicalPartitionStyle,
} from '@pwt-ms/types';
import type { StandaloneServerEntity } from './entities/standalone-server.entity';
import type { StandaloneDiscoveryRunEntity } from './entities/standalone-discovery-run.entity';
import { defaultPhysicalPort } from './standalone-inventory.constants';

/** DECIMAL / BIGINT columns arrive as strings from pg; null/undefined stay null. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export type FindingCounts = Record<AssessmentSeverity, number>;

export function findingCounts(findings: AssessmentFindingV1[] | null | undefined): FindingCounts {
  const out: FindingCounts = { blocker: 0, warning: 0, info: 0 };
  for (const f of findings ?? []) if (f && f.severity in out) out[f.severity]++;
  return out;
}

/** GET /servers list item: registration, status, summary columns, blockerCount and finding counts. */
export interface PhysicalServerView {
  id: string;
  migrationProjectId: string;
  address: string;
  osFamily: PhysicalOsFamily | null;
  credentialId: string | null;
  /** Stored port; null = family default (see effectivePort). */
  port: number | null;
  /** Port actually used; null when osFamily is unknown. */
  effectivePort: number | null;
  winrmScheme: 'https' | 'http';
  verifyCert: boolean;
  useSudo: boolean;
  /** Pinned SSH host key fingerprint (public, ADR-013). */
  sshHostKeySha256: string | null;
  connectionStatus: PhysicalConnectionStatus;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastErrorType: DiscoveryErrorType | null;
  lastErrorMessage: string | null;
  /** Run that produced the current inventory. */
  lastRunId: string | null;
  hostname: string | null;
  fqdn: string | null;
  osName: string | null;
  osVersion: string | null;
  osBuild: string | null;
  cpuModel: string | null;
  cpuCores: number | null;
  cpuLogicalProcessors: number | null;
  totalRamGb: number | null;
  totalDiskGb: number | null;
  ipAddresses: string[];
  macAddresses: string[];
  domain: string | null;
  domainJoined: boolean | null;
  bootMode: PhysicalBootMode | null;
  secureBootEnabled: boolean | null;
  tpmPresent: boolean | null;
  tpmVersion: string | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  isVirtual: boolean | null;
  virtualPlatform: string | null;
  architecture: string | null;
  kernelVersion: string | null;
  hasLvm: boolean | null;
  hasSoftwareRaid: boolean | null;
  hasDynamicDisks: boolean | null;
  bootDiskPartitionStyle: PhysicalPartitionStyle | null;
  blockerCount: number;
  findingCounts: FindingCounts;
  findingsRulesVersion: string | null;
  findingsEvaluatedAt: Date | null;
  discoveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** GET /servers/:id adds the full inventory and the findings. */
export interface PhysicalServerDetailView extends PhysicalServerView {
  inventory: PhysicalDiscoveryResultV1 | null;
  findings: AssessmentFindingV1[];
}

export function toServerView(s: StandaloneServerEntity): PhysicalServerView {
  const osFamily = s.osFamily ?? null;
  return {
    id: s.id,
    migrationProjectId: s.migrationProjectId,
    address: s.address,
    osFamily,
    credentialId: s.credentialId ?? null,
    port: s.port ?? null,
    effectivePort: s.port ?? (osFamily ? defaultPhysicalPort(osFamily, s.winrmScheme ?? 'https') : null),
    winrmScheme: s.winrmScheme ?? 'https',
    verifyCert: s.verifyCert ?? true,
    useSudo: s.useSudo ?? false,
    sshHostKeySha256: s.sshHostKeySha256 ?? null,
    connectionStatus: s.connectionStatus ?? 'unknown',
    lastAttemptAt: s.lastAttemptAt ?? null,
    lastSuccessAt: s.lastSuccessAt ?? null,
    lastErrorType: s.lastErrorType ?? null,
    lastErrorMessage: s.lastErrorMessage ?? null,
    lastRunId: s.lastRunId ?? null,
    hostname: s.hostname ?? null,
    fqdn: s.fqdn ?? null,
    osName: s.osName ?? null,
    osVersion: s.osVersion ?? null,
    osBuild: s.osBuild ?? null,
    cpuModel: s.cpuModel ?? null,
    cpuCores: s.cpuCores ?? null,
    cpuLogicalProcessors: s.cpuLogicalProcessors ?? null,
    totalRamGb: num(s.totalRamGb),
    totalDiskGb: num(s.totalDiskGb),
    ipAddresses: s.ipAddresses ?? [],
    macAddresses: s.macAddresses ?? [],
    domain: s.domain ?? null,
    domainJoined: s.domainJoined ?? null,
    bootMode: s.bootMode ?? null,
    secureBootEnabled: s.secureBootEnabled ?? null,
    tpmPresent: s.tpmPresent ?? null,
    tpmVersion: s.tpmVersion ?? null,
    manufacturer: s.manufacturer ?? null,
    model: s.model ?? null,
    serialNumber: s.serialNumber ?? null,
    isVirtual: s.isVirtual ?? null,
    virtualPlatform: s.virtualPlatform ?? null,
    architecture: s.architecture ?? null,
    kernelVersion: s.kernelVersion ?? null,
    hasLvm: s.hasLvm ?? null,
    hasSoftwareRaid: s.hasSoftwareRaid ?? null,
    hasDynamicDisks: s.hasDynamicDisks ?? null,
    bootDiskPartitionStyle: s.bootDiskPartitionStyle ?? null,
    blockerCount: s.blockerCount ?? 0,
    findingCounts: findingCounts(s.findings),
    findingsRulesVersion: s.findingsRulesVersion ?? null,
    findingsEvaluatedAt: s.findingsEvaluatedAt ?? null,
    discoveredAt: s.discoveredAt ?? null,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export function toServerDetailView(s: StandaloneServerEntity): PhysicalServerDetailView {
  return { ...toServerView(s), inventory: s.inventory ?? null, findings: s.findings ?? [] };
}

export interface PhysicalDiscoveryRunView {
  id: string;
  migrationProjectId: string;
  serverId: string;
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
  diskCount: number | null;
  findingsCount: number | null;
  blockerCount: number | null;
  warnings: PhysicalDiscoveryResultV1['warnings'];
}

const ms = (a: Date | null | undefined, b: Date | null | undefined): number | null =>
  a && b ? new Date(b).getTime() - new Date(a).getTime() : null;

export function toRunView(r: StandaloneDiscoveryRunEntity): PhysicalDiscoveryRunView {
  return {
    id: r.id,
    migrationProjectId: r.migrationProjectId,
    serverId: r.serverId,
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
    diskCount: r.diskCount ?? null,
    findingsCount: r.findingsCount ?? null,
    blockerCount: r.blockerCount ?? null,
    warnings: r.warnings ?? [],
  };
}
