import { createHash } from 'crypto';

const SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_INVENTORY_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000;
const SENSITIVE_KEY = /(password|secret|token|privatekey|passphrase|credential)/i;
const VOLATILE_KEY = /^(capturedAt|createdAt|updatedAt|lastSeenAt|discoveredAt)$/i;

export interface HyperVInventorySnapshot {
  schemaVersion: number;
  source: 'migration-center';
  capturedAt: string;
  sourceCapturedAt: string[];
  sourceHost: Record<string, unknown>;
  targetHost: Record<string, unknown>;
  vms: Record<string, unknown>[];
  fingerprint: string;
}

function sanitize(value: unknown, key?: string): unknown {
  if (key && SENSITIVE_KEY.test(key)) return undefined;
  if (value === undefined || typeof value === 'function') return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => sanitize(item)).filter((item) => item !== undefined);
  const output: Record<string, unknown> = {};
  for (const name of Object.keys(value as Record<string, unknown>).sort()) {
    const item = sanitize((value as Record<string, unknown>)[name], name);
    if (item !== undefined) output[name] = item;
  }
  return output;
}

function canonicalize(value: unknown, ignoreVolatile = false): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalize(item, ignoreVolatile));
  if (!value || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    if (ignoreVolatile && VOLATILE_KEY.test(key)) continue;
    if (key === 'fingerprint') continue;
    result[key] = canonicalize((value as Record<string, unknown>)[key], ignoreVolatile);
  }
  return result;
}

export function stableSerialize(value: unknown, ignoreVolatile = false): string {
  return JSON.stringify(canonicalize(value, ignoreVolatile));
}

export function inventorySnapshotFingerprint(snapshot: Omit<HyperVInventorySnapshot, 'fingerprint'> | HyperVInventorySnapshot): string {
  const { capturedAt: _capturedAt, sourceCapturedAt: _sourceCapturedAt, fingerprint: _fingerprint, ...content } = snapshot as HyperVInventorySnapshot;
  return createHash('sha256').update(stableSerialize(content, true), 'utf8').digest('hex');
}

export function createHyperVInventorySnapshot(input: {
  capturedAt?: string;
  sourceHost: unknown;
  targetHost: unknown;
  vms: unknown[];
}): HyperVInventorySnapshot {
  const sourceHost = sanitize(input.sourceHost) as Record<string, unknown>;
  const targetHost = sanitize(input.targetHost) as Record<string, unknown>;
  const vmId = (item: Record<string, unknown>): string => {
    const vm = item.vm as Record<string, unknown> | undefined;
    return typeof vm?.id === 'string' ? vm.id : '';
  };
  const vms = (sanitize(input.vms) as Record<string, unknown>[]).sort((left, right) => vmId(left).localeCompare(vmId(right)));
  const sourceCapturedAt = [input.sourceHost, input.targetHost, ...input.vms]
    .map((item) => item && typeof item === 'object' ? (item as Record<string, unknown>).capturedAt : undefined)
    .filter((item): item is string => typeof item === 'string')
    .sort();
  const snapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    source: 'migration-center' as const,
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    sourceCapturedAt,
    sourceHost,
    targetHost,
    vms,
  };
  return { ...snapshot, fingerprint: inventorySnapshotFingerprint(snapshot) };
}

export function isInventorySnapshotFresh(snapshot: HyperVInventorySnapshot | null | undefined, now = new Date()): boolean {
  if (!snapshot || snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || snapshot.source !== 'migration-center') return false;
  if (!Number.isFinite(Date.parse(snapshot.capturedAt))) return false;
  return now.getTime() - Date.parse(snapshot.capturedAt) >= 0 && now.getTime() - Date.parse(snapshot.capturedAt) <= MAX_INVENTORY_SNAPSHOT_AGE_MS;
}

export function isInventorySnapshotValid(snapshot: HyperVInventorySnapshot | null | undefined): snapshot is HyperVInventorySnapshot {
  return Boolean(snapshot && snapshot.fingerprint === inventorySnapshotFingerprint(snapshot) && snapshot.sourceHost && snapshot.targetHost && Array.isArray(snapshot.vms));
}
