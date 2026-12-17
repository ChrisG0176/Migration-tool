import type { DiscoveryErrorType, HyperVConnectionStatus } from '@pwt-ms/types';

export const HYPERV_DISCOVERY_QUEUE = 'hyperv-discovery';
export const HYPERV_JOB_DISCOVER_HOST = 'discover-host';
export const HYPERV_JOB_RESYNC_ALL = 'resync-all';

/** DI token for the HyperVAdapter (tests inject one built with a fake WinRM client factory). */
export const HYPERV_ADAPTER = Symbol('PWT_MS_HYPERV_ADAPTER');

/** Synchronous test-connection budget (IMPLEMENTATION_PLAN §4a). */
export const HYPERV_TEST_CONNECTION_TIMEOUT_MS = 30_000;

/** Actor id of scheduled re-syncs (run.actorId and audit actor). */
export const SCHEDULER_ACTOR_ID = 'system:scheduler';

/** Env var holding the re-sync cron expression; unset/empty = scheduled re-sync off. */
export const RESYNC_CRON_ENV = 'PWT_MS_HYPERV_RESYNC_CRON';

/**
 * Bull v3 retention: completed jobs kept 24 h / max 1000, failed jobs 7 days (age in seconds).
 * Discovery jobs get ONE attempt: a retry after an auth failure would be a second login attempt
 * (account lockout); the run row records the failure instead.
 */
export const HYPERV_DISCOVERY_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

/** Bull job payload: ids only — host settings and credentialId are read from the DB in the worker. */
export interface HyperVDiscoveryJobData {
  runId: string;
  hostId: string;
  /** Ownership scope copied from the host at enqueue time; never a secret. */
  tenantId?: string;
}

/** errorType → host.connectionStatus (IMPLEMENTATION_PLAN §4a). */
export function connectionStatusFor(errorType: DiscoveryErrorType): HyperVConnectionStatus {
  switch (errorType) {
    case 'auth': return 'auth-failed';
    case 'timeout': return 'timeout';
    case 'connection': return 'unreachable';
    case 'hyperv-role-missing': return 'hyperv-role-missing';
    default: return 'error';
  }
}

/** Default WinRM port for a scheme. */
export function defaultWinRmPort(scheme: 'https' | 'http'): number {
  return scheme === 'http' ? 5985 : 5986;
}
