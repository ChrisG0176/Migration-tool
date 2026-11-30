import type {
  AssessmentFindingV1,
  DiscoveryErrorType,
  DiscoveryRunStatus,
  DiscoveryRunTrigger,
  PhysicalBootMode,
  PhysicalConnectionStatus,
  PhysicalDiscoveryResultV1,
  PhysicalDiscoveryWarning,
  PhysicalOsFamily,
} from '@pwt-ms/types';
import { ApiError, api } from '@/lib/api-client';
import type { CredentialKind } from '@/lib/api/credentials';

/**
 * Physical server inventory API (`/migration-center/standalone-inventory`,
 * IMPLEMENTATION_PLAN §4b, ADR-010/012/013).
 *
 * This is the only file that knows the HTTP shapes of the M2 routes. Response
 * shapes follow the Lead Architect's M2 response decisions (mirroring M1): list
 * items are the server row summary, the detail adds `inventory` + `findings`.
 * Values the backend could not collect are `null` and must be shown as unknown,
 * never as 0/false. Dates arrive as ISO strings.
 */

export type WinRmScheme = 'https' | 'http';
export type OsFamilyFilter = PhysicalOsFamily | 'all';

export interface FindingCounts {
  blocker: number;
  warning: number;
  info: number;
}

/** `GET servers` list item (server row summary). */
export interface PhysicalServerSummary {
  id: string;
  migrationProjectId: string;
  // Registration
  address: string;
  /** NULL only for legacy rows; discovery refuses those (409). */
  osFamily: PhysicalOsFamily | null;
  credentialId: string | null;
  /** NULL = family default (5986 WinRM https / 5985 http / 22 SSH). */
  port: number | null;
  winrmScheme: WinRmScheme;
  verifyCert: boolean;
  useSudo: boolean;
  /** Pinned SSH host key (`SHA256:<base64>`), Linux only (ADR-013). */
  sshHostKeySha256: string | null;
  // Status
  connectionStatus: PhysicalConnectionStatus;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorType: DiscoveryErrorType | null;
  lastErrorMessage: string | null;
  lastRunId: string | null;
  // Summary (null until a successful discovery)
  hostname: string | null;
  fqdn: string | null;
  osName: string | null;
  osVersion: string | null;
  discoveredAt: string | null;
  bootMode: PhysicalBootMode | null;
  secureBootEnabled: boolean | null;
  tpmPresent: boolean | null;
  isVirtual: boolean | null;
  virtualPlatform: string | null;
  manufacturer: string | null;
  model: string | null;
  cpuCores: number | null;
  totalRamGb: number | null;
  /** NULL when any disk size is unknown (never 0 for unknown). */
  totalDiskGb: number | null;
  blockerCount: number;
  findingCounts: FindingCounts;
  createdAt?: string;
  updatedAt?: string;
}

/** `GET servers/:id`. */
export interface PhysicalServerDetail extends PhysicalServerSummary {
  inventory: PhysicalDiscoveryResultV1 | null;
  findings: AssessmentFindingV1[];
  findingsEvaluatedAt: string | null;
  /** Rules version that produced `findings` (DB column `findingsRulesVersion`); optional in the response. */
  findingsRulesVersion?: string | null;
}

export interface RegisterServerRequest {
  migrationProjectId: string;
  address: string;
  osFamily: PhysicalOsFamily;
  credentialId: string;
  /** Omitted = family default. */
  port?: number | null;
  /** Windows only. */
  winrmScheme?: WinRmScheme;
  /** Windows (https) only. */
  verifyCert?: boolean;
  /** Linux only. */
  useSudo?: boolean;
}

/** `PATCH servers/:id` (§4b). `osFamily` and `migrationProjectId` cannot be changed. */
export interface UpdateServerRequest {
  address?: string;
  /** `null` resets to the family default. */
  port?: number | null;
  credentialId?: string;
  winrmScheme?: WinRmScheme;
  verifyCert?: boolean;
  useSudo?: boolean;
}

/**
 * `POST servers/:id/test-connection` (synchronous, 30 s). Mirrors M1's
 * `{ok, errorType?, message?}`; the adapter's `testConnection()` facts
 * (§4b: hostname, osName, elevated, hostKeyFingerprint) are optional extras.
 */
export interface ServerTestConnectionResult {
  ok: boolean;
  errorType?: DiscoveryErrorType;
  message?: string;
  hostname?: string | null;
  osName?: string | null;
  elevated?: boolean | null;
  hostKeyFingerprint?: string | null;
}

export interface DiscoverResponse {
  runId: string;
}

export interface PhysicalDiscoveryRun {
  id: string;
  migrationProjectId: string;
  serverId: string;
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
  diskCount: number | null;
  findingsCount: number | null;
  blockerCount: number | null;
  warnings: PhysicalDiscoveryWarning[];
}

export const PHYSICAL_BASE = '/migration-center/standalone-inventory';

const seg = (value: string) => encodeURIComponent(value);

function withQuery(path: string, params: Record<string, string | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export interface ServerListQuery {
  migrationProjectId: string;
  osFamily?: OsFamilyFilter;
}

export const physicalPaths = {
  servers: (query: ServerListQuery) =>
    withQuery(`${PHYSICAL_BASE}/servers`, {
      migrationProjectId: query.migrationProjectId,
      osFamily: query.osFamily && query.osFamily !== 'all' ? query.osFamily : undefined,
    }),
  register: () => `${PHYSICAL_BASE}/servers`,
  server: (serverId: string) => `${PHYSICAL_BASE}/servers/${seg(serverId)}`,
  testConnection: (serverId: string) => `${PHYSICAL_BASE}/servers/${seg(serverId)}/test-connection`,
  discover: (serverId: string) => `${PHYSICAL_BASE}/servers/${seg(serverId)}/discover`,
  serverRuns: (serverId: string) => `${PHYSICAL_BASE}/servers/${seg(serverId)}/runs`,
  run: (runId: string) => `${PHYSICAL_BASE}/runs/${seg(runId)}`,
};

/** Credential kinds the backend accepts per OS family (§4b: 400 otherwise). */
export function credentialKindsForFamily(family: PhysicalOsFamily): readonly CredentialKind[] {
  return family === 'windows' ? ['winrm'] : ['ssh-password', 'ssh-key'];
}

/**
 * POST body with exactly the contract fields. Family-specific settings of the
 * other family are left out; an empty/default port is omitted (family default).
 */
export function buildRegisterServerBody(input: RegisterServerRequest): RegisterServerRequest {
  const body: RegisterServerRequest = {
    migrationProjectId: input.migrationProjectId,
    address: input.address.trim(),
    osFamily: input.osFamily,
    credentialId: input.credentialId,
  };
  if (typeof input.port === 'number') body.port = input.port;
  if (input.osFamily === 'windows') {
    body.winrmScheme = input.winrmScheme ?? 'https';
    body.verifyCert = input.verifyCert ?? true;
  } else {
    body.useSudo = input.useSudo ?? false;
  }
  return body;
}

/** PATCH body for the given family: only fields that apply to it. */
export function buildUpdateServerBody(family: PhysicalOsFamily | null, input: UpdateServerRequest): UpdateServerRequest {
  const body: UpdateServerRequest = {};
  if (input.address !== undefined) body.address = input.address.trim();
  if (input.port !== undefined) body.port = input.port;
  if (input.credentialId !== undefined) body.credentialId = input.credentialId;
  if (family !== 'linux') {
    if (input.winrmScheme !== undefined) body.winrmScheme = input.winrmScheme;
    if (input.verifyCert !== undefined) body.verifyCert = input.verifyCert;
  }
  if (family !== 'windows' && input.useSudo !== undefined) body.useSudo = input.useSudo;
  return body;
}

export const listServers = (query: ServerListQuery) =>
  api.get<PhysicalServerSummary[]>(physicalPaths.servers(query));

export const getServer = (serverId: string) => api.get<PhysicalServerDetail>(physicalPaths.server(serverId));

export const registerServer = (input: RegisterServerRequest) =>
  api.post<PhysicalServerSummary>(physicalPaths.register(), buildRegisterServerBody(input));

export const updateServer = (serverId: string, family: PhysicalOsFamily | null, patch: UpdateServerRequest) =>
  api.patch<PhysicalServerSummary>(physicalPaths.server(serverId), buildUpdateServerBody(family, patch));

/**
 * Admin only, audited (ADR-013). Clears the pinned SSH host key; the next
 * connection pins the key it is offered. Sent alone, never mixed with other fields.
 */
export const resetServerHostKey = (serverId: string) =>
  api.patch<PhysicalServerSummary>(physicalPaths.server(serverId), { resetHostKey: true });

/** 204. Removes only the inventory record; nothing on the server is touched. */
export const deleteServer = (serverId: string) => api.delete<void>(physicalPaths.server(serverId));

export const testServerConnection = (serverId: string) =>
  api.post<ServerTestConnectionResult>(physicalPaths.testConnection(serverId), {});

/** 202 `{runId}`. */
export const discoverServer = (serverId: string) => api.post<DiscoverResponse>(physicalPaths.discover(serverId), {});

export const listServerRuns = (serverId: string) =>
  api.get<PhysicalDiscoveryRun[]>(physicalPaths.serverRuns(serverId));

export const getServerRun = (runId: string) => api.get<PhysicalDiscoveryRun>(physicalPaths.run(runId));

/** TanStack Query keys, shared so mutations can invalidate precisely. */
export const physicalKeys = {
  all: ['physical'] as const,
  servers: (projectId: string) => ['physical', 'servers', projectId] as const,
  serverList: (query: ServerListQuery) => ['physical', 'servers', query.migrationProjectId, query.osFamily ?? 'all'] as const,
  server: (serverId: string) => ['physical', 'server', serverId] as const,
  serverRuns: (serverId: string) => ['physical', 'server', serverId, 'runs'] as const,
  run: (runId: string) => ['physical', 'run', runId] as const,
};

// ─── Error mapping (§4b) ─────────────────────────────────────────────────────

export type ServerOperation = 'register' | 'update' | 'delete' | 'test' | 'discover' | 'resetHostKey';

/**
 * i18n key under `physical.apiError` that explains what the user can do about a
 * failed call, from the §4b status codes. The backend message itself is always
 * shown as well (ApiErrorAlert); this only adds the action hint.
 */
export function serverErrorHintKey(op: ServerOperation, err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  switch (err.status) {
    case 400:
      return op === 'register' || op === 'update' ? 'registerInvalid' : null;
    case 403:
      return op === 'resetHostKey' ? 'resetHostKeyForbidden' : null;
    case 409:
      if (op === 'register' || op === 'update') return 'duplicateAddress';
      if (op === 'discover' || op === 'test') return 'osFamilyMissing';
      return null;
    default:
      return null;
  }
}
