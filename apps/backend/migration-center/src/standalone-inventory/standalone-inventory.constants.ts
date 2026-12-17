import type { DiscoveryErrorType, PhysicalConnectionStatus, PhysicalDiscoveryResultV1, PhysicalOsFamily } from '@pwt-ms/types';
import {
  LinuxInventoryAdapter,
  WindowsInventoryAdapter,
  type LinuxInventoryAdapterOptions,
  type LinuxTestConnectionResult,
  type WindowsInventoryAdapterOptions,
  type WindowsInventoryTestConnectionResult,
} from '@pwt-ms/discovery-adapters';

export const PHYSICAL_DISCOVERY_QUEUE = 'physical-discovery';
export const PHYSICAL_JOB_DISCOVER_SERVER = 'discover-server';
export const PHYSICAL_JOB_RESYNC_ALL = 'resync-all';

/** Synchronous test-connection budget (IMPLEMENTATION_PLAN §4b). */
export const PHYSICAL_TEST_CONNECTION_TIMEOUT_MS = 30_000;

/** Actor id of scheduled re-syncs (run.actorId and audit actor). */
export const SCHEDULER_ACTOR_ID = 'system:scheduler';

/** Env var holding the re-sync cron expression; unset/empty = scheduled re-sync off. */
export const PHYSICAL_RESYNC_CRON_ENV = 'PWT_MS_PHYSICAL_RESYNC_CRON';

/** Development only: lets the target policy accept loopback addresses (127.0.0.0/8, ::1, localhost). */
export const ALLOW_LOOPBACK_ENV = 'PWT_MS_INVENTORY_ALLOW_LOOPBACK';

export function inventoryAllowLoopback(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[ALLOW_LOOPBACK_ENV] ?? '').trim().toLowerCase() === 'true';
}

/**
 * Bull v3 retention (as M0-05): completed jobs kept 24 h / max 1000, failed jobs 7 days.
 * One attempt only: a retry after an auth failure is a second login attempt (lockout) and a
 * host-key mismatch must never be retried (ADR-013). The run row records the failure.
 */
export const PHYSICAL_DISCOVERY_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

/** Bull job payload: ids only. Server settings and credentialId are read from the DB in the worker. */
export interface PhysicalDiscoveryJobData {
  runId: string;
  serverId: string;
  /** Ownership scope copied from the server at enqueue time; never a secret. */
  tenantId?: string;
}

/** Managed credential kinds accepted per OS family (§4b). */
export const CREDENTIAL_KINDS_FOR: Record<PhysicalOsFamily, readonly ('winrm' | 'ssh-password' | 'ssh-key')[]> = {
  windows: ['winrm'],
  linux: ['ssh-password', 'ssh-key'],
};

/** errorType → server.connectionStatus (IMPLEMENTATION_PLAN §4b). */
export function physicalConnectionStatusFor(errorType: DiscoveryErrorType): PhysicalConnectionStatus {
  switch (errorType) {
    case 'auth': return 'auth-failed';
    case 'timeout': return 'timeout';
    case 'connection': return 'unreachable';
    case 'host-key-mismatch': return 'host-key-mismatch';
    case 'unsupported-os': return 'unsupported-os';
    default: return 'error';
  }
}

/** Effective port when the row's `port` is NULL (family default). */
export function defaultPhysicalPort(osFamily: PhysicalOsFamily, winrmScheme: 'https' | 'http'): number {
  if (osFamily === 'linux') return 22;
  return winrmScheme === 'http' ? 5985 : 5986;
}

/** What the service needs from an inventory adapter (both adapters satisfy it). */
export interface PhysicalInventoryAdapterLike {
  discover(): Promise<PhysicalDiscoveryResultV1>;
  testConnection(): Promise<WindowsInventoryTestConnectionResult | LinuxTestConnectionResult>;
}

export interface LinuxInventoryAdapterLike extends PhysicalInventoryAdapterLike {
  testConnection(): Promise<LinuxTestConnectionResult>;
  readonly lastHostKeyFingerprint: string | null;
}

/**
 * Builds one adapter per connection from the server's settings and the freshly resolved secret.
 * Tests inject a factory that adds a fake WinRM/SSH client factory and a fake DNS resolver.
 */
export interface PhysicalAdapterFactory {
  windows(options: WindowsInventoryAdapterOptions): PhysicalInventoryAdapterLike;
  linux(options: LinuxInventoryAdapterOptions): LinuxInventoryAdapterLike;
}

/** DI token for the PhysicalAdapterFactory. */
export const PHYSICAL_ADAPTER_FACTORY = Symbol('PWT_MS_PHYSICAL_ADAPTER_FACTORY');

/** Production factory: the real adapters (real WinRM / ssh2 transport and DNS). */
export const defaultPhysicalAdapterFactory: PhysicalAdapterFactory = {
  windows: (o) => new WindowsInventoryAdapter(o),
  linux: (o) => new LinuxInventoryAdapter(o),
};
