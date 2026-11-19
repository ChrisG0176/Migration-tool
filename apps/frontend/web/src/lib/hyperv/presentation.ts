import type {
  DiscoveryErrorType,
  DiscoveryRunStatus,
  HyperVConnectionStatus,
} from '@pwt-ms/types';
import type { HyperVVmRecord, WinRmScheme } from '@/lib/api/hyperv';

/**
 * Pure presentation helpers for the Hyper-V screens. No React, no i18n lookups:
 * they return tones and message keys so they can be unit-tested with Vitest only.
 */

export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

export const TONE_CLASSES: Record<Tone, string> = {
  success: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  danger: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  info: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
  neutral: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
};

export const CONNECTION_STATUSES: readonly HyperVConnectionStatus[] = [
  'unknown', 'ok', 'auth-failed', 'unreachable', 'timeout', 'hyperv-role-missing', 'error',
];

const CONNECTION_TONE: Record<HyperVConnectionStatus, Tone> = {
  ok: 'success',
  unknown: 'neutral',
  'auth-failed': 'danger',
  unreachable: 'danger',
  timeout: 'warning',
  'hyperv-role-missing': 'warning',
  error: 'danger',
};

/** Unknown/future values fall back to neutral rather than throwing. */
export function connectionStatusTone(status: string | null | undefined): Tone {
  return (status && CONNECTION_TONE[status as HyperVConnectionStatus]) || 'neutral';
}

/** i18n key under `hyperv.status` for a connection status; unknown values map to `unknown`. */
export function connectionStatusKey(status: string | null | undefined): HyperVConnectionStatus {
  return status && (CONNECTION_STATUSES as readonly string[]).includes(status)
    ? (status as HyperVConnectionStatus)
    : 'unknown';
}

export const DISCOVERY_ERROR_TYPES: readonly DiscoveryErrorType[] = [
  'auth', 'timeout', 'connection', 'hyperv-role-missing', 'remote-script', 'parse', 'unknown',
];

/** i18n key under `hyperv.errorType` / `hyperv.errorExplain`. Unrecognised values → `unknown`. */
export function errorTypeKey(errorType: string | null | undefined): DiscoveryErrorType | null {
  if (!errorType) return null;
  return (DISCOVERY_ERROR_TYPES as readonly string[]).includes(errorType)
    ? (errorType as DiscoveryErrorType)
    : 'unknown';
}

/** Error type implied by a connection status (§4a mapping, read backwards), for hosts without `lastErrorType`. */
export function errorTypeForConnectionStatus(status: HyperVConnectionStatus): DiscoveryErrorType | null {
  switch (status) {
    case 'auth-failed': return 'auth';
    case 'timeout': return 'timeout';
    case 'unreachable': return 'connection';
    case 'hyperv-role-missing': return 'hyperv-role-missing';
    case 'error': return 'unknown';
    default: return null;
  }
}

const RUN_TONE: Record<DiscoveryRunStatus, Tone> = {
  queued: 'neutral',
  running: 'info',
  succeeded: 'success',
  partial: 'warning',
  failed: 'danger',
};

export function runStatusTone(status: string | null | undefined): Tone {
  return (status && RUN_TONE[status as DiscoveryRunStatus]) || 'neutral';
}

export function isRunTerminal(status: DiscoveryRunStatus | string | null | undefined): boolean {
  return status === 'succeeded' || status === 'partial' || status === 'failed';
}

/** Poll interval for a run: 2 s while queued/running, stop once terminal. */
export function runPollInterval(status: DiscoveryRunStatus | string | null | undefined): number | false {
  return isRunTerminal(status) ? false : 2000;
}

// ─── WinRM settings ──────────────────────────────────────────────────────────

export const WINRM_DEFAULT_PORT: Record<WinRmScheme, number> = { https: 5986, http: 5985 };

export function defaultWinRmPort(scheme: WinRmScheme): number {
  return WINRM_DEFAULT_PORT[scheme];
}

/**
 * Port after the scheme changes: follow the default if the port was empty or
 * still the previous scheme's default; keep a port the user typed themselves.
 */
export function portAfterSchemeChange(currentPort: string, previous: WinRmScheme, next: WinRmScheme): string {
  const trimmed = currentPort.trim();
  if (trimmed === '' || trimmed === String(WINRM_DEFAULT_PORT[previous])) {
    return String(WINRM_DEFAULT_PORT[next]);
  }
  return trimmed;
}

/** Parses a TCP port; returns null for anything outside 1..65535 or non-integer. */
export function parsePort(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

// ─── Values that may be unknown ──────────────────────────────────────────────

/** Formats a number, or returns null when the backend could not read it (never 0). */
export function formatNumber(value: number | null | undefined, locale: string, maxFractionDigits = 1): string | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: maxFractionDigits }).format(value);
}

export function formatGb(value: number | null | undefined, locale: string): string | null {
  const n = formatNumber(value, locale, value !== null && value !== undefined && Math.abs(value) < 10 ? 2 : 1);
  return n === null ? null : `${n} GB`;
}

/** Capacity "free / total" text; null when either side is unknown. */
export function formatCapacity(freeGb: number | null, totalGb: number | null, locale: string): {
  free: string | null;
  total: string | null;
  usedPercent: number | null;
} {
  const usedPercent =
    freeGb !== null && totalGb !== null && totalGb > 0
      ? Math.min(100, Math.max(0, Math.round(((totalGb - freeGb) / totalGb) * 100)))
      : null;
  return { free: formatGb(freeGb, locale), total: formatGb(totalGb, locale), usedPercent };
}

/**
 * Disk summary for a VM list row from the backend's `diskCount` and
 * `totalDiskVirtualGb` (null when any disk size is unknown → shown as Unknown,
 * never 0). A VM with no disks has a real total of 0.
 */
export function vmDiskSummary(
  vm: { diskCount: number | null | undefined; totalDiskVirtualGb: number | null | undefined },
  locale: string,
): { diskCount: number | null; total: string | null } {
  const diskCount = typeof vm.diskCount === 'number' ? vm.diskCount : null;
  return { diskCount, total: formatGb(vm.totalDiskVirtualGb, locale) };
}

/** Tri-state boolean → i18n key under `hyperv.common`. */
export function triStateKey(value: boolean | null | undefined): 'yes' | 'no' | 'unknown' {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return 'unknown';
}

// ─── VM filters ──────────────────────────────────────────────────────────────

export interface VmClientFilter {
  generation: 'all' | 'gen1' | 'gen2';
  state: 'all' | string;
}

/**
 * Generation and state are filtered client-side: the contract only defines
 * `hostId`, `migrationProjectId` and `presence` as query parameters.
 */
export function filterVms<T extends Pick<HyperVVmRecord, 'generation' | 'state'>>(vms: T[], filter: VmClientFilter): T[] {
  return vms.filter(
    (vm) =>
      (filter.generation === 'all' || vm.generation === filter.generation) &&
      (filter.state === 'all' || vm.state === filter.state),
  );
}

/** Firmware fields only apply to Gen2; Gen1 shows "not applicable" instead of "unknown". */
export function firmwareApplies(generation: string | null | undefined, firmwareGeneration?: number | null): boolean {
  if (firmwareGeneration === 2 || generation === 'gen2') return true;
  return false;
}
