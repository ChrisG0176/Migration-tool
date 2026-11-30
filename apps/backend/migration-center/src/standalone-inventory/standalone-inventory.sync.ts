// ProWinTech Migration Suite — migration-center — physical server inventory sync (ADR-012, IMPLEMENTATION_PLAN §4b)
//
// applyPhysicalDiscoveryResult() writes ONE successful (or partial) discovery of ONE server. The
// caller runs it inside a single transaction, so a failure part-way leaves the inventory exactly as
// it was. The server row keeps its id: re-discovery replaces `inventory`, the summary columns and
// the findings in place. Values that could not be read stay NULL; nothing is invented.
import { IsNull, type EntityManager } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { evaluatePhysical, physicalRulesVersion } from '@pwt-ms/assessment-rules';
import type {
  AssessmentFindingV1, DiscoveryRunStatus, PhysicalDiscoveryResultV1, PhysicalDiscoveryWarning, PhysicalPartitionStyle,
} from '@pwt-ms/types';
import { StandaloneServerEntity } from './entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from './entities/standalone-discovery-run.entity';

const GIB = 1024 ** 3;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface PhysicalSyncContext {
  server: StandaloneServerEntity;
  runId: string;
  now: Date;
  /** Linux only: the fingerprint observed by this connection; pinned when the server has none (ADR-013). */
  observedHostKey: string | null;
}

export interface PhysicalSyncOutcome {
  status: Extract<DiscoveryRunStatus, 'succeeded' | 'partial'>;
  findings: AssessmentFindingV1[];
  findingsCount: number;
  blockerCount: number;
  diskCount: number;
  warnings: PhysicalDiscoveryWarning[];
  /** The fingerprint pinned by this sync (first success), or null when nothing was pinned. */
  pinnedHostKey: string | null;
}

/**
 * Lead Architect decision (M2): a run is `partial` only when at least one warning has a reason
 * other than `not-applicable` (e.g. Secure Boot on a BIOS machine is not a gap).
 */
export function runStatusFor(warnings: readonly PhysicalDiscoveryWarning[]): 'succeeded' | 'partial' {
  return warnings.some((w) => w.reason !== 'not-applicable') ? 'partial' : 'succeeded';
}

/** A section has a real collection gap (not just "not applicable"). */
function hasGap(warnings: readonly PhysicalDiscoveryWarning[], ...sections: string[]): boolean {
  return warnings.some((w) => sections.includes(w.section) && w.reason !== 'not-applicable');
}

/** Sum of disk sizes in GiB; NULL when any size is unknown or the disk section has a gap with no disks. */
export function totalDiskGb(result: PhysicalDiscoveryResultV1): number | null {
  if (result.disks.length === 0) return hasGap(result.warnings, 'disks') ? null : 0;
  let total = 0;
  for (const d of result.disks) {
    if (d.sizeBytes === null || d.sizeBytes === undefined) return null;
    total += d.sizeBytes;
  }
  return round2(total / GIB);
}

/** Partition style of the boot disk (isBoot first, then isSystem); NULL when no disk is flagged. */
export function bootDiskPartitionStyle(result: PhysicalDiscoveryResultV1): PhysicalPartitionStyle | null {
  const disk = result.disks.find((d) => d.isBoot === true) ?? result.disks.find((d) => d.isSystem === true);
  return disk ? disk.partitionStyle : null;
}

/** true when LVM is in use, false when the tools ran and found none (or Windows), NULL when unknown. */
export function hasLvm(result: PhysicalDiscoveryResultV1): boolean | null {
  if (result.os.family === 'windows') return false;
  if (!result.lvm) return null;
  return result.lvm.volumeGroups.length > 0 || result.lvm.logicalVolumes.length > 0;
}

export function hasSoftwareRaid(result: PhysicalDiscoveryResultV1): boolean | null {
  if (result.softwareRaid.length > 0) return true;
  return hasGap(result.warnings, 'raid') ? null : false;
}

export function hasDynamicDisks(result: PhysicalDiscoveryResultV1): boolean | null {
  if (result.disks.some((d) => d.isDynamic === true)) return true;
  if (result.disks.some((d) => d.isDynamic === null || d.isDynamic === undefined)) return null;
  if (result.disks.length === 0 && hasGap(result.warnings, 'disks')) return null;
  return false;
}

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Columns of standalone_servers written from one discovery result (status columns excluded). */
export function inventoryColumns(
  result: PhysicalDiscoveryResultV1,
  findings: AssessmentFindingV1[],
  ctx: Pick<PhysicalSyncContext, 'server' | 'now'>,
): QueryDeepPartialEntity<StandaloneServerEntity> {
  const { os, hardware: hw, firmware: fw } = result;
  const osFamily = ctx.server.osFamily ?? os.family;
  return {
    inventory: result as unknown as QueryDeepPartialEntity<StandaloneServerEntity>['inventory'],
    // ── Summary columns ──
    bootMode: fw.bootMode,
    secureBootEnabled: fw.secureBootEnabled,
    tpmPresent: fw.tpmPresent,
    tpmVersion: fw.tpmVersion,
    manufacturer: hw.manufacturer,
    model: hw.model,
    serialNumber: hw.serialNumber,
    isVirtual: hw.isVirtual,
    virtualPlatform: hw.virtualPlatform,
    architecture: hw.architecture,
    kernelVersion: os.kernelVersion,
    hasLvm: hasLvm(result),
    hasSoftwareRaid: hasSoftwareRaid(result),
    hasDynamicDisks: hasDynamicDisks(result),
    bootDiskPartitionStyle: bootDiskPartitionStyle(result),
    // ── Findings (M2-04) ──
    findings: findings as unknown as QueryDeepPartialEntity<StandaloneServerEntity>['findings'],
    findingsRulesVersion: physicalRulesVersion(),
    findingsEvaluatedAt: ctx.now,
    blockerCount: findings.filter((f) => f.severity === 'blocker').length,
    // ── Legacy scalars ──
    hostname: os.hostname,
    fqdn: os.fqdn as string | undefined,
    osName: os.name,
    osVersion: os.version,
    osBuild: os.build as string | undefined,
    osType: osFamily,
    cpuModel: hw.cpuModel,
    cpuCores: hw.cpuCores,
    cpuLogicalProcessors: hw.cpuLogicalProcessors,
    totalRamGb: hw.memoryBytes === null || hw.memoryBytes === undefined ? null : round2(hw.memoryBytes / GIB),
    totalDiskGb: totalDiskGb(result),
    ipAddresses: uniq(result.nics.flatMap((n) => n.ipAddresses.map((a) => a.address)).filter(Boolean)),
    // MACs come normalised from the adapters.
    macAddresses: uniq(result.nics.map((n) => n.macAddress).filter((m): m is string => !!m)),
    domain: os.domain as string | undefined,
    domainJoined: os.domainJoined,
    discoveredAt: ctx.now,
  };
}

/**
 * Applies a successful discovery. Must run inside the caller's transaction (`m`); writes the server
 * row (inventory, summary, findings, legacy scalars, status, host key pin) and the run row.
 */
export async function applyPhysicalDiscoveryResult(
  m: EntityManager,
  ctx: PhysicalSyncContext,
  result: PhysicalDiscoveryResultV1,
): Promise<PhysicalSyncOutcome> {
  const { server, runId, now } = ctx;
  const findings = evaluatePhysical(result);
  const blockerCount = findings.filter((f) => f.severity === 'blocker').length;
  const warnings = [...result.warnings];
  const status = runStatusFor(warnings);
  const pinnedHostKey = server.osFamily === 'linux' && !server.sshHostKeySha256 && ctx.observedHostKey ? ctx.observedHostKey : null;

  await m.update(StandaloneServerEntity, { id: server.id }, {
    ...inventoryColumns(result, findings, ctx),
    connectionStatus: 'ok',
    lastAttemptAt: now,
    lastSuccessAt: now,
    lastErrorType: null,
    lastErrorMessage: null,
    lastRunId: runId,
  });

  // Pinning is deliberately conditional. Two first-use connections can finish at the same
  // time; only the one that observes the NULL pin may claim it (ADR-013 / M2-09).
  let appliedPin: string | null = null;
  if (pinnedHostKey) {
    const pinUpdate = await m.update(
      StandaloneServerEntity,
      { id: server.id, sshHostKeySha256: IsNull() },
      { sshHostKeySha256: pinnedHostKey },
    );
    // Some lightweight unit EntityManagers return void from update(); real TypeORM returns an
    // affected count. Treat void as success for those fakes, but honour an explicit zero as the
    // concurrent pin loser.
    if (pinUpdate.affected === undefined || pinUpdate.affected > 0) appliedPin = pinnedHostKey;
  }

  await m.update(StandaloneDiscoveryRunEntity, { id: runId }, {
    status,
    finishedAt: now,
    errorType: null,
    errorMessage: null,
    scriptVersion: result.scriptVersion,
    schemaVersion: result.schemaVersion,
    rawOutputSha256: result.rawOutputSha256,
    diskCount: result.disks.length,
    findingsCount: findings.length,
    blockerCount,
    warnings: warnings as unknown as QueryDeepPartialEntity<StandaloneDiscoveryRunEntity>['warnings'],
  });

  return { status, findings, findingsCount: findings.length, blockerCount, diskCount: result.disks.length, warnings, pinnedHostKey: appliedPin };
}
