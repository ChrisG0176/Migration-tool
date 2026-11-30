import type {
  AssessmentFindingV1,
  AssessmentResult,
  AssessmentSeverity,
  DiscoveryErrorType,
  PhysicalCollectionGapReason,
  PhysicalConnectionStatus,
  PhysicalHyperVGuestSupportV1,
  PhysicalOsFamily,
  PhysicalServiceV1,
  PhysicalVolumeV1,
} from '@pwt-ms/types';
import type { PhysicalServerSummary, WinRmScheme } from '@/lib/api/physical';
import { can } from '@/lib/auth/roles';
import type { Tone } from '@/lib/hyperv/presentation';

/**
 * Pure presentation helpers for the physical server screens (M2-06). No React,
 * no i18n lookups: they return tones, message keys and formatted values so they
 * can be unit-tested with Vitest. `null` always means "could not be read" and is
 * never turned into 0, false or "passed".
 */

// ─── Bytes ───────────────────────────────────────────────────────────────────

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const;

/**
 * Binary units (the §4b rules talk about 2 TiB / 2040 GiB limits, so sizes are
 * shown in the same units). Null/undefined/NaN/negative → null (unknown).
 */
export function formatBytes(bytes: number | null | undefined, locale: string): string | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : value < 10 ? 2 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${BYTE_UNITS[unit]}`;
}

/** Percentage used from size/free bytes; null if either is unknown or size is 0. */
export function usedPercent(sizeBytes: number | null | undefined, freeBytes: number | null | undefined): number | null {
  if (sizeBytes === null || sizeBytes === undefined || freeBytes === null || freeBytes === undefined || sizeBytes <= 0) return null;
  return Math.min(100, Math.max(0, Math.round(((sizeBytes - freeBytes) / sizeBytes) * 100)));
}

// ─── Connection status and errors ────────────────────────────────────────────

export const PHYSICAL_CONNECTION_STATUSES: readonly PhysicalConnectionStatus[] = [
  'unknown', 'ok', 'auth-failed', 'unreachable', 'timeout', 'host-key-mismatch', 'unsupported-os', 'error',
];

const CONNECTION_TONE: Record<PhysicalConnectionStatus, Tone> = {
  ok: 'success',
  unknown: 'neutral',
  'auth-failed': 'danger',
  unreachable: 'danger',
  timeout: 'warning',
  'host-key-mismatch': 'danger',
  'unsupported-os': 'warning',
  error: 'danger',
};

export function physicalStatusTone(status: string | null | undefined): Tone {
  return (status && CONNECTION_TONE[status as PhysicalConnectionStatus]) || 'neutral';
}

/** i18n key under `physical.status`; unrecognised values map to `unknown`. */
export function physicalStatusKey(status: string | null | undefined): PhysicalConnectionStatus {
  return status && (PHYSICAL_CONNECTION_STATUSES as readonly string[]).includes(status)
    ? (status as PhysicalConnectionStatus)
    : 'unknown';
}

export const PHYSICAL_ERROR_TYPES: readonly DiscoveryErrorType[] = [
  'auth', 'timeout', 'connection', 'host-key-mismatch', 'unsupported-os', 'hyperv-role-missing', 'remote-script', 'parse', 'unknown',
];

/** i18n key under `physical.errorType` / `physical.errorExplain`. Unrecognised → `unknown`. */
export function physicalErrorTypeKey(errorType: string | null | undefined): DiscoveryErrorType | null {
  if (!errorType) return null;
  return (PHYSICAL_ERROR_TYPES as readonly string[]).includes(errorType) ? (errorType as DiscoveryErrorType) : 'unknown';
}

/** §4b error mapping read backwards, for rows without `lastErrorType`. */
export function errorTypeForPhysicalStatus(status: PhysicalConnectionStatus): DiscoveryErrorType | null {
  switch (status) {
    case 'auth-failed': return 'auth';
    case 'timeout': return 'timeout';
    case 'unreachable': return 'connection';
    case 'host-key-mismatch': return 'host-key-mismatch';
    case 'unsupported-os': return 'unsupported-os';
    case 'error': return 'unknown';
    default: return null;
  }
}

/** True when the status is a failure that should be shown with its error. */
export function isFailureStatus(status: string | null | undefined): boolean {
  const key = physicalStatusKey(status);
  return key !== 'ok' && key !== 'unknown';
}

// ─── Registration defaults ───────────────────────────────────────────────────

export function defaultServerPort(family: PhysicalOsFamily, scheme: WinRmScheme = 'https'): number {
  if (family === 'linux') return 22;
  return scheme === 'https' ? 5986 : 5985;
}

/** Effective port of a server row: the stored port or the family default (§4b: NULL = default). */
export function effectivePort(server: Pick<PhysicalServerSummary, 'port' | 'osFamily' | 'winrmScheme'>): number | null {
  if (typeof server.port === 'number') return server.port;
  if (!server.osFamily) return null;
  return defaultServerPort(server.osFamily, server.winrmScheme);
}

// ─── Findings ────────────────────────────────────────────────────────────────

const SEVERITY_RANK: Record<AssessmentSeverity, number> = { blocker: 0, warning: 1, info: 2 };
const RESULT_RANK: Record<AssessmentResult, number> = { fail: 0, unknown: 1, warn: 2, pass: 3 };

/**
 * Display order: severity (blocker, warning, info), then result (fail, unknown,
 * warn), then rule id. Pass results are implicit in §4b and are not listed.
 * Unknown severities/results sort last instead of throwing.
 */
export function sortFindings(findings: readonly AssessmentFindingV1[]): AssessmentFindingV1[] {
  return findings
    .filter((f) => f.result !== 'pass')
    .slice()
    .sort((a, b) =>
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      (RESULT_RANK[a.result] ?? 9) - (RESULT_RANK[b.result] ?? 9) ||
      a.ruleId.localeCompare(b.ruleId) ||
      (a.ref ?? '').localeCompare(b.ref ?? ''),
    );
}

export type FindingKind = 'blocker' | 'unknown' | 'warning' | 'info';

/**
 * How a finding is presented. `unknown` results always get their own kind
 * ("unknown — not checked") whatever their severity, so they are never
 * mistaken for passed or for a confirmed problem.
 */
export function findingKind(f: Pick<AssessmentFindingV1, 'result' | 'severity'>): FindingKind {
  if (f.result === 'unknown') return 'unknown';
  if (f.severity === 'blocker' && f.result === 'fail') return 'blocker';
  if (f.severity === 'info') return 'info';
  return 'warning';
}

const FINDING_TONE: Record<FindingKind, Tone> = { blocker: 'danger', unknown: 'neutral', warning: 'warning', info: 'info' };

export function findingTone(f: Pick<AssessmentFindingV1, 'result' | 'severity'>): Tone {
  return FINDING_TONE[findingKind(f)];
}

export function countFindingKinds(findings: readonly AssessmentFindingV1[]): Record<FindingKind, number> {
  const out: Record<FindingKind, number> = { blocker: 0, unknown: 0, warning: 0, info: 0 };
  for (const f of findings) if (f.result !== 'pass') out[findingKind(f)] += 1;
  return out;
}

/** Evidence as display rows: primitives as text, arrays joined, objects as JSON. Null stays null. */
export function evidenceRows(evidence: Record<string, unknown> | null | undefined): { key: string; value: string | null }[] {
  if (!evidence || typeof evidence !== 'object') return [];
  return Object.entries(evidence).map(([key, v]) => ({ key, value: evidenceValue(v) }));
}

function evidenceValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (Array.isArray(v) && v.every((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x))) {
    return v.map((x) => (x === null ? 'null' : String(x))).join(', ');
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

// ─── Collection warnings ─────────────────────────────────────────────────────

export const GAP_REASONS: readonly PhysicalCollectionGapReason[] = [
  'insufficient-privileges', 'command-missing', 'command-failed', 'not-applicable',
];

/** i18n key under `physical.gapReason`; unrecognised → null (raw value shown). */
export function gapReasonKey(reason: string | null | undefined): PhysicalCollectionGapReason | null {
  return reason && (GAP_REASONS as readonly string[]).includes(reason) ? (reason as PhysicalCollectionGapReason) : null;
}

// ─── Services ────────────────────────────────────────────────────────────────

/** Case-insensitive search over name, display name, state, start mode and account. */
export function filterServices<T extends PhysicalServiceV1>(services: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const sorted = services.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!q) return sorted;
  return sorted.filter((s) =>
    [s.name, s.displayName, s.state, s.startMode, s.account].some((v) => v?.toLowerCase().includes(q)),
  );
}

export function serviceStateTone(state: string | null | undefined): Tone {
  switch (state?.toLowerCase()) {
    case 'running': return 'success';
    case 'failed': return 'danger';
    case 'stopped': return 'neutral';
    case 'paused': return 'warning';
    default: return 'neutral';
  }
}

// ─── Linux Hyper-V guest modules ─────────────────────────────────────────────

/** Required for a Hyper-V boot (rule `physical.linux.hv-drivers`). */
export const HV_REQUIRED_MODULES = ['hv_vmbus', 'hv_storvsc', 'hv_netvsc'] as const;
export const HV_OPTIONAL_MODULES = ['hv_utils', 'hyperv_keyboard', 'hid_hyperv'] as const;

export type HvModuleState = 'loaded' | 'available' | 'missing' | 'unknown';

export interface HvModuleRow {
  name: string;
  required: boolean;
  state: HvModuleState;
}

/**
 * One row per known module. `support === null` (not collected) → every module
 * `unknown`; never reported as missing or present.
 */
export function hvModuleRows(support: PhysicalHyperVGuestSupportV1 | null | undefined): HvModuleRow[] {
  const names = [...HV_REQUIRED_MODULES, ...HV_OPTIONAL_MODULES] as readonly string[];
  const extra = support
    ? [...support.modulesLoaded, ...support.modulesAvailable].filter((m) => !names.includes(m))
    : [];
  return [...names, ...Array.from(new Set(extra)).sort()].map((name) => ({
    name,
    required: (HV_REQUIRED_MODULES as readonly string[]).includes(name),
    state: !support
      ? 'unknown'
      : support.modulesLoaded.includes(name)
        ? 'loaded'
        : support.modulesAvailable.includes(name)
          ? 'available'
          : 'missing',
  }));
}

const HV_MODULE_TONE: Record<HvModuleState, Tone> = { loaded: 'success', available: 'info', missing: 'danger', unknown: 'neutral' };

export function hvModuleTone(row: HvModuleRow): Tone {
  if (row.state === 'missing' && !row.required) return 'warning';
  return HV_MODULE_TONE[row.state];
}

// ─── Volumes ─────────────────────────────────────────────────────────────────

export function volumesById(volumes: readonly PhysicalVolumeV1[] | null | undefined): Map<string, PhysicalVolumeV1> {
  return new Map((volumes ?? []).map((v) => [v.id, v]));
}

/** "C:", "/", "/boot" … for a volume; null when it has no mount point or letter. */
export function volumeMountLabel(v: Pick<PhysicalVolumeV1, 'driveLetter' | 'mountPoints'>): string | null {
  const parts: string[] = [];
  if (v.driveLetter) parts.push(v.driveLetter.endsWith(':') ? v.driveLetter : `${v.driveLetter}:`);
  for (const m of v.mountPoints ?? []) if (!parts.includes(m)) parts.push(m);
  return parts.length > 0 ? parts.join(', ') : null;
}

export function encryptionTone(enc: string | null | undefined): Tone {
  if (enc === 'bitlocker' || enc === 'luks') return 'warning';
  if (enc === 'none') return 'neutral';
  return 'neutral';
}

// ─── Host key (ADR-013) ──────────────────────────────────────────────────────

export type HostKeyState = 'not-applicable' | 'mismatch' | 'pinned' | 'not-pinned';

export function hostKeyState(server: Pick<PhysicalServerSummary, 'osFamily' | 'connectionStatus' | 'sshHostKeySha256'>): HostKeyState {
  if (server.osFamily !== 'linux') return 'not-applicable';
  if (server.connectionStatus === 'host-key-mismatch') return 'mismatch';
  return server.sshHostKeySha256 ? 'pinned' : 'not-pinned';
}

// ─── Role gating ─────────────────────────────────────────────────────────────

export interface ServerActionFlags {
  register: boolean;
  test: boolean;
  discover: boolean;
  edit: boolean;
  delete: boolean;
  /** Only shown when there is a pin (or a mismatch) to clear. */
  resetHostKey: boolean;
}

/**
 * Which actions the UI offers (mirrors §4b `@Roles`; the backend stays the
 * enforcement point). Viewer: none. Engineer: no delete, no host-key reset.
 */
export function serverActions(
  roles: readonly string[] | null | undefined,
  server?: Pick<PhysicalServerSummary, 'osFamily' | 'connectionStatus' | 'sshHostKeySha256'> | null,
): ServerActionFlags {
  const operate = can(roles, 'operateServers');
  const keyState = server ? hostKeyState(server) : 'not-applicable';
  return {
    register: operate,
    test: operate && !!server,
    discover: operate && !!server,
    edit: operate && !!server,
    delete: can(roles, 'deleteServers') && !!server,
    resetHostKey: can(roles, 'resetHostKey') && (keyState === 'pinned' || keyState === 'mismatch'),
  };
}
