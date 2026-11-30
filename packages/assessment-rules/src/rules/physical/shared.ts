/**
 * Helpers shared by the discovery-time physical rules (M2-04, IMPLEMENTATION_PLAN.md §4b).
 *
 * Everything here is pure: no I/O, no clock, no randomness. Helpers never turn a missing fact
 * (null) into a default; they return null so the rule can emit an 'unknown' finding.
 */
import type { AssessmentFindingV1, PhysicalDiscoveryResultV1, PhysicalDiskV1, PhysicalVolumeV1 } from '@pwt-ms/types';

export const GIB = 2 ** 30;
export const TIB = 2 ** 40;

export interface RuleMeta {
  id: string;
  version: number;
}

export type FindingBody = Omit<AssessmentFindingV1, 'ruleId' | 'ruleVersion'>;

export function finding(meta: RuleMeta, body: FindingBody): AssessmentFindingV1 {
  return { ruleId: meta.id, ruleVersion: meta.version, ...body };
}

/** The disk facts a rule quotes as evidence. Sizes are bytes. */
export function diskEvidence(d: PhysicalDiskV1): Record<string, unknown> {
  return {
    diskKey: d.key,
    number: d.number,
    devicePath: d.devicePath,
    model: d.model,
    busType: d.busType,
    sizeBytes: d.sizeBytes,
    partitionStyle: d.partitionStyle,
    isBoot: d.isBoot,
    isSystem: d.isSystem,
    isDynamic: d.isDynamic,
    isRemote: d.isRemote,
  };
}

export function volumeEvidence(v: PhysicalVolumeV1): Record<string, unknown> {
  return {
    volumeId: v.id,
    kind: v.kind,
    driveLetter: v.driveLetter,
    mountPoints: v.mountPoints,
    label: v.label,
    fileSystem: v.fileSystem,
    sizeBytes: v.sizeBytes,
    encryption: v.encryption,
    diskKeys: v.diskKeys,
  };
}

/**
 * Whether a disk holds the boot or system volume (or the EFI system partition).
 * true  = a disk- or partition-level flag says so.
 * false = every disk and partition flag is explicitly false.
 * null  = no flag is true and at least one is unknown.
 */
export function isBootOrSystemDisk(d: PhysicalDiskV1): boolean | null {
  const flags: (boolean | null)[] = [d.isBoot, d.isSystem];
  for (const p of d.partitions) flags.push(p.isBoot, p.isSystem, p.isEsp);
  if (flags.some((f) => f === true)) return true;
  if (flags.every((f) => f === false)) return false;
  return null;
}

/** 'unknown' finding for disk rules when the inventory contains no disks at all. */
export function noDisksFinding(meta: RuleMeta, title: string): AssessmentFindingV1 {
  return finding(meta, {
    result: 'unknown',
    severity: 'warning',
    title,
    explanation:
      'The inventory contains no disks, so this check could not be evaluated. This is treated as unknown, not as passed.',
    evidence: { diskCount: 0 },
    correctiveActions: [
      'Check the discovery warnings for the disks section and re-run discovery with an account that can read the disk layout.',
    ],
    ref: null,
  });
}

export function noVolumesFinding(meta: RuleMeta, title: string): AssessmentFindingV1 {
  return finding(meta, {
    result: 'unknown',
    severity: 'warning',
    title,
    explanation:
      'The inventory contains no volumes, so this check could not be evaluated. This is treated as unknown, not as passed.',
    evidence: { volumeCount: 0 },
    correctiveActions: [
      'Check the discovery warnings for the volumes section and re-run discovery with an account that can read volume information.',
    ],
    ref: null,
  });
}

/** Parses a dotted version ('10.0.17763', '18.04', '15.4') into numbers; null when there is no leading number. */
export function parseVersion(text: string | null | undefined): number[] | null {
  if (text == null) return null;
  const m = /(\d+(?:\.\d+)*)/.exec(text);
  if (!m) return null;
  return m[1].split('.').map((p) => Number.parseInt(p, 10));
}

/** Compares two numeric versions; missing components count as 0. */
export function compareVersion(a: readonly number[], b: readonly number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export type Inventory = PhysicalDiscoveryResultV1;
