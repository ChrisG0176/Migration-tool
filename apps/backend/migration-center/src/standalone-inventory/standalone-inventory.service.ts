// ProWinTech Migration Suite — migration-center — physical (standalone) server inventory service (M2-05)
//
// Server registration, connection tests, queued discovery runs and the inventory sync
// (ADR-012, ADR-013, IMPLEMENTATION_PLAN §4b). Discovery is read-only on the source (ADR-009):
// this service only drives the adapters' read-only collectors, and deleting a server only
// removes inventory records here. Physical sources are never powered off or reconfigured.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, type FindOptionsWhere } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { AuditService, auditActorFromJwt, type AuditActor, type AuditJwtLike } from '@pwt-ms/audit';
import {
  checkTargetAddress,
  discoveryErrorTypeOf,
  type LinuxInventoryAdapterOptions,
  type SshCredentials,
  type WindowsInventoryAdapterOptions,
} from '@pwt-ms/discovery-adapters';
import type {
  DiscoveryErrorType, DiscoveryRunTrigger, PhysicalConnectionStatus, PhysicalDiscoveryResultV1, PhysicalOsFamily,
} from '@pwt-ms/types';
import { StandaloneServerEntity } from './entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from './entities/standalone-discovery-run.entity';
import { CredentialsService } from '../credentials/credentials.service';
import { MigrationProjectService } from '../migration-project/migration-project.service';
import type { ResolvedCredential } from '../credentials/credentials.types';
import { UpsertStandaloneServerDto } from './dto/upsert-standalone-server.dto';
import { ListPhysicalServersQueryDto, RegisterPhysicalServerDto, UpdatePhysicalServerDto } from './dto/server.dto';
import {
  CREDENTIAL_KINDS_FOR,
  PHYSICAL_ADAPTER_FACTORY,
  PHYSICAL_DISCOVERY_JOB_OPTIONS,
  PHYSICAL_DISCOVERY_QUEUE,
  PHYSICAL_JOB_DISCOVER_SERVER,
  PHYSICAL_TEST_CONNECTION_TIMEOUT_MS,
  SCHEDULER_ACTOR_ID,
  inventoryAllowLoopback,
  physicalConnectionStatusFor,
  type LinuxInventoryAdapterLike,
  type PhysicalAdapterFactory,
  type PhysicalDiscoveryJobData,
  type PhysicalInventoryAdapterLike,
} from './standalone-inventory.constants';
import { applyPhysicalDiscoveryResult } from './standalone-inventory.sync';
import {
  num, toRunView, toServerDetailView, toServerView,
  type PhysicalDiscoveryRunView, type PhysicalServerDetailView, type PhysicalServerView,
} from './standalone-inventory.views';

export type { PhysicalDiscoveryJobData } from './standalone-inventory.constants';

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const MAX_ERROR_MESSAGE = 1000;
const TARGET = 'physical-server';
const SYSTEM_ACTOR = 'system:migration-center';

/** Who triggered something: a JWT user, or the scheduler. */
export type Requester = AuditJwtLike | typeof SCHEDULER_ACTOR_ID;

export interface PhysicalTestConnectionResponse {
  ok: boolean;
  runId: string;
  connectionStatus: PhysicalConnectionStatus;
  errorType?: DiscoveryErrorType;
  message?: string;
  hostname?: string | null;
  osName?: string | null;
  /** Admin/root (or a working `sudo -n`) — null when it could not be determined. */
  elevated?: boolean | null;
  /** Linux: fingerprint observed on this connection (public). */
  hostKeyFingerprint?: string | null;
  /** Linux: true when this test pinned the host key (first success, ADR-013). */
  hostKeyPinned?: boolean;
}

export interface PhysicalResyncSummary {
  enqueued: string[];
  skippedAuthFailed: number;
  skippedHostKeyMismatch: number;
  skippedNotDiscoverable: number;
  skippedBusy: number;
  failed: number;
}

export interface PhysicalServerSnapshot {
  capturedAt: Date;
  server: PhysicalServerDetailView;
}

interface Failure {
  ok: false;
  errorType: DiscoveryErrorType;
  message: string;
  /** host-key-mismatch only: the fingerprint the server presented (public). */
  observedFingerprint?: string | null;
}

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return e?.driverError?.code ?? e?.code;
}

/** Error text safe to store/return: secrets replaced, single line, bounded length. */
export function sanitizeErrorMessage(message: string, secrets: (string | undefined)[] = []): string {
  let m = String(message ?? '');
  for (const s of secrets) if (s && s.length >= 3) m = m.split(s).join('[REDACTED]');
  m = m.replace(/[\r\n]+/g, ' ').trim();
  return m.length > MAX_ERROR_MESSAGE ? `${m.slice(0, MAX_ERROR_MESSAGE)}…` : m;
}

export function isAdmin(user: AuditJwtLike): boolean {
  return (user.realm_access?.roles ?? []).includes('admin');
}

class TimeoutError extends Error {
  readonly errorType = 'timeout' as const;
}

const actorOf = (r: Requester): AuditActor => (r === SCHEDULER_ACTOR_ID ? { id: SCHEDULER_ACTOR_ID } : auditActorFromJwt(r));

@Injectable()
export class StandaloneInventoryService {
  private readonly logger = new Logger(StandaloneInventoryService.name);
  /** Overridable in tests; the contract value is 30 s. */
  testConnectionTimeoutMs = PHYSICAL_TEST_CONNECTION_TIMEOUT_MS;

  constructor(
    @InjectRepository(StandaloneServerEntity) private readonly serverRepo: Repository<StandaloneServerEntity>,
    @InjectRepository(StandaloneDiscoveryRunEntity) private readonly runRepo: Repository<StandaloneDiscoveryRunEntity>,
    @InjectQueue(PHYSICAL_DISCOVERY_QUEUE) private readonly discoveryQueue: Queue,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
    @Inject(PHYSICAL_ADAPTER_FACTORY) private readonly adapters: PhysicalAdapterFactory,
    @Optional() private readonly projects?: MigrationProjectService,
  ) {}

  // ─── Servers ──────────────────────────────────────────────────────────────

  async registerServer(dto: RegisterPhysicalServerDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<PhysicalServerView> {
    const actor = auditActorFromJwt(user);
    await this.assertTenantProject(dto.migrationProjectId, tenantId);
    const address = dto.address.trim();
    const auditFail = (reason: string, extra: Record<string, unknown> = {}) => this.audit.record({
      actor, action: 'physical.server.create', target: { type: TARGET }, outcome: 'failure', correlationId,
      details: { reason, migrationProjectId: dto.migrationProjectId, address, osFamily: dto.osFamily, ...extra },
    });

    const verdict = checkTargetAddress(address, { allowLoopback: inventoryAllowLoopback() });
    if (!verdict.ok) {
      await auditFail('target-policy', { policy: verdict.reason });
      throw new BadRequestException(`address ${address} is not a permitted inventory target: ${verdict.reason}`);
    }
    try {
      await this.assertCredentialKind(dto.credentialId, dto.osFamily, tenantId);
    } catch (err) {
      await auditFail('credential-invalid');
      throw err;
    }
    if (await this.findByAddress(dto.migrationProjectId, address, tenantId)) {
      await auditFail('duplicate-address');
      throw new ConflictException(`Server ${address} is already registered in this project`);
    }

    const entity = this.serverRepo.create({
      migrationProjectId: dto.migrationProjectId,
      tenantId: tenantId ?? null,
      address,
      osFamily: dto.osFamily,
      osType: dto.osFamily,
      credentialId: dto.credentialId,
      port: dto.port ?? null,
      winrmScheme: dto.winrmScheme ?? 'https',
      verifyCert: dto.verifyCert ?? true,
      useSudo: dto.useSudo ?? false,
      sshHostKeySha256: null,
      connectionStatus: 'unknown',
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastErrorType: null,
      lastErrorMessage: null,
      lastRunId: null,
      inventory: null,
      findings: [],
      blockerCount: 0,
      discoveredAt: null,
      domainJoined: null,
      metadata: {},
    });
    let saved: StandaloneServerEntity;
    try {
      saved = await this.serverRepo.save(entity);
    } catch (err) {
      throw await this.mapWriteError(err, address, auditFail);
    }
    await this.audit.record({
      actor, action: 'physical.server.create', target: { type: TARGET, id: saved.id }, outcome: 'success', correlationId,
      details: {
        migrationProjectId: saved.migrationProjectId, address, osFamily: saved.osFamily, credentialId: saved.credentialId,
        port: saved.port, winrmScheme: saved.winrmScheme, verifyCert: saved.verifyCert, useSudo: saved.useSudo,
      },
    });
    this.logger.log(`Physical server ${saved.id} registered (${address}, ${saved.osFamily})`);
    return toServerView(saved);
  }

  async listServers(q: ListPhysicalServersQueryDto = {}, tenantId?: string): Promise<PhysicalServerView[]> {
    const where: FindOptionsWhere<StandaloneServerEntity> = {};
    if (q.migrationProjectId) where.migrationProjectId = q.migrationProjectId;
    if (q.osFamily) where.osFamily = q.osFamily;
    if (tenantId) where.tenantId = tenantId;
    const rows = await this.serverRepo.find({ where, order: { address: 'ASC' } });
    return rows.map(toServerView);
  }

  async getServerDetail(id: string, tenantId?: string): Promise<PhysicalServerDetailView> {
    return toServerDetailView(await this.getEntity(id, tenantId));
  }

  async updateServer(id: string, dto: UpdatePhysicalServerDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<PhysicalServerView> {
    const actor = auditActorFromJwt(user);
    const auditFail = (reason: string, action = 'physical.server.update') => this.audit.record({
      actor, action, target: { type: TARGET, id }, outcome: 'failure', correlationId, details: { reason },
    });
    // resetHostKey is admin-only (ADR-013); PATCH itself is admin + engineer. Refuse the whole request.
    if (dto.resetHostKey === true && !isAdmin(user)) {
      await auditFail('forbidden', 'physical.server.host-key-reset');
      throw new ForbiddenException('resetHostKey requires the admin role');
    }
    const server = await this.getEntity(id, tenantId);
    const patch: QueryDeepPartialEntity<StandaloneServerEntity> = {};

    if (dto.resetHostKey === true && server.osFamily !== 'linux') {
      await auditFail('not-linux', 'physical.server.host-key-reset');
      throw new BadRequestException('resetHostKey applies to Linux servers only (SSH host key)');
    }
    if (dto.address !== undefined && dto.address.trim() !== server.address) {
      const address = dto.address.trim();
      const verdict = checkTargetAddress(address, { allowLoopback: inventoryAllowLoopback() });
      if (!verdict.ok) {
        await auditFail('target-policy');
        throw new BadRequestException(`address ${address} is not a permitted inventory target: ${verdict.reason}`);
      }
      const other = await this.findByAddress(server.migrationProjectId, address, tenantId);
      if (other && other.id !== id) {
        await auditFail('duplicate-address');
        throw new ConflictException(`Server ${address} is already registered in this project`);
      }
      patch.address = address;
    }
    // osFamily may only be filled on a legacy row (NULL); a set family never changes (re-register instead).
    if (dto.osFamily !== undefined && dto.osFamily !== server.osFamily) {
      if (server.osFamily) {
        await auditFail('os-family-immutable');
        throw new BadRequestException(`osFamily is already ${server.osFamily} and cannot be changed; register the server again instead`);
      }
      patch.osFamily = dto.osFamily;
      patch.osType = dto.osFamily;
    }
    const family = (patch.osFamily as PhysicalOsFamily | undefined) ?? server.osFamily;
    const credentialId = dto.credentialId ?? server.credentialId;
    const credentialChanged = dto.credentialId !== undefined && dto.credentialId !== server.credentialId;
    // Check the credential kind when the credential changes, or when the family is newly set on a row that already has one.
    if (credentialId && (credentialChanged || 'osFamily' in patch)) {
      try {
        await this.assertCredentialKind(credentialId, family, tenantId);
      } catch (err) {
        await auditFail('credential-invalid');
        throw err;
      }
      if (credentialChanged) patch.credentialId = credentialId;
    }
    if (dto.port !== undefined && (dto.port ?? null) !== (server.port ?? null)) patch.port = dto.port ?? null;
    if (dto.winrmScheme !== undefined && dto.winrmScheme !== server.winrmScheme) patch.winrmScheme = dto.winrmScheme;
    if (dto.verifyCert !== undefined && dto.verifyCert !== server.verifyCert) patch.verifyCert = dto.verifyCert;
    if (dto.useSudo !== undefined && dto.useSudo !== server.useSudo) patch.useSudo = dto.useSudo;

    const previousFingerprint = server.sshHostKeySha256 ?? null;
    const resetting = dto.resetHostKey === true;
    if (resetting) patch.sshHostKeySha256 = null;

    const connectionChanged = ['osFamily', 'address', 'credentialId', 'port', 'winrmScheme', 'verifyCert', 'useSudo'].some((k) => k in patch);
    // The old status says nothing about the new settings — except a host-key mismatch, which only an
    // admin reset clears (ADR-013: never retried automatically).
    if (resetting || (connectionChanged && server.connectionStatus !== 'host-key-mismatch')) {
      Object.assign(patch, { connectionStatus: 'unknown', lastErrorType: null, lastErrorMessage: null });
    }
    if (Object.keys(patch).length === 0) return toServerView(server);

    try {
      await this.serverRepo.update({ id }, patch);
    } catch (err) {
      throw await this.mapWriteError(err, (patch.address as string | undefined) ?? server.address, (r) => auditFail(r));
    }
    const changed = Object.keys(patch).filter((k) => !['connectionStatus', 'lastErrorType', 'lastErrorMessage', 'sshHostKeySha256'].includes(k));
    if (resetting) {
      await this.audit.record({
        actor, action: 'physical.server.host-key-reset', target: { type: TARGET, id }, outcome: 'success', correlationId,
        details: { previousFingerprint, address: (patch.address as string | undefined) ?? server.address },
      });
      this.logger.log(`Physical server ${id}: SSH host key pin cleared by ${user.sub}`);
    }
    if (changed.length > 0) {
      await this.audit.record({
        actor, action: 'physical.server.update', target: { type: TARGET, id }, outcome: 'success', correlationId, details: { changed },
      });
    }
    return toServerView(await this.getEntity(id, tenantId));
  }

  /** Removes the server's inventory records (runs cascade). Nothing on the server is touched. */
  async removeServer(id: string, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<void> {
    const actor = auditActorFromJwt(user);
    const server = await this.serverRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!server) {
      await this.audit.record({ actor, action: 'physical.server.delete', target: { type: TARGET, id }, outcome: 'failure', correlationId, details: { reason: 'not-found' } });
      throw new NotFoundException(`Physical server ${id} not found`);
    }
    try {
      await this.serverRepo.delete({ id });
    } catch (err) {
      if (pgCode(err) === PG_FK_VIOLATION) {
        await this.audit.record({ actor, action: 'physical.server.delete', target: { type: TARGET, id }, outcome: 'failure', correlationId, details: { reason: 'referenced' } });
        throw new ConflictException('Physical server is still referenced by other records');
      }
      throw err;
    }
    await this.audit.record({
      actor, action: 'physical.server.delete', target: { type: TARGET, id }, outcome: 'success', correlationId,
      details: { migrationProjectId: server.migrationProjectId, address: server.address, scope: 'inventory-only' },
    });
    this.logger.log(`Physical server ${id} (${server.address}) removed from inventory`);
  }

  // ─── Test connection (synchronous) ──────────────────────────────────────

  async testConnection(id: string, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<PhysicalTestConnectionResponse> {
    const actor = auditActorFromJwt(user);
    const server = await this.getEntity(id, tenantId);
    const { osFamily, credentialId } = this.requireDiscoverable(server);
    const startedAt = new Date();
    const run = await this.runRepo.save(this.runRepo.create({
      migrationProjectId: server.migrationProjectId, tenantId: server.tenantId, serverId: server.id, trigger: 'test-connection', status: 'running',
      actorId: user.sub, queuedAt: startedAt, startedAt, warnings: [],
    }));

    type Ok = { ok: true; hostname: string | null; osName: string | null; elevated: boolean | null; hostKeyFingerprint: string | null };
    let outcome: Ok | Failure;
    let resolved: ResolvedCredential | undefined;
    const secrets: (string | undefined)[] = [];
    try {
      resolved = await this.credentials.resolveSecret(credentialId, { actorId: SYSTEM_ACTOR, purpose: 'physical-test-connection', correlationId: run.id, tenantId: server.tenantId ?? undefined }, CREDENTIAL_KINDS_FOR[osFamily]);
      secrets.push(resolved.secret, resolved.passphrase);
      const conn = this.buildAdapter(server, osFamily, resolved, this.testConnectionTimeoutMs);
      try {
        const r = await this.withTimeout(conn.adapter.testConnection(), this.testConnectionTimeoutMs);
        outcome = { ok: true, hostname: r.hostname, osName: r.osName, elevated: r.elevated, hostKeyFingerprint: r.hostKeyFingerprint ?? null };
      } finally {
        conn.wipe();
      }
    } catch (err) {
      outcome = this.failureFrom(err, secrets);
    } finally {
      if (resolved) { resolved.secret = ''; resolved.passphrase = undefined; }
    }

    const now = new Date();
    const connectionStatus: PhysicalConnectionStatus = outcome.ok ? 'ok' : physicalConnectionStatusFor(outcome.errorType);
    const pin = outcome.ok && osFamily === 'linux' && !server.sshHostKeySha256 && outcome.hostKeyFingerprint ? outcome.hostKeyFingerprint : null;
    await this.serverRepo.manager.transaction(async (m) => {
      await m.update(StandaloneDiscoveryRunEntity, { id: run.id }, {
        status: outcome.ok ? 'succeeded' : 'failed', finishedAt: now,
        errorType: outcome.ok ? null : outcome.errorType, errorMessage: outcome.ok ? null : outcome.message,
      });
      await m.update(StandaloneServerEntity, { id: server.id }, {
        connectionStatus, lastAttemptAt: now,
        lastErrorType: outcome.ok ? null : outcome.errorType, lastErrorMessage: outcome.ok ? null : outcome.message,
        ...(pin ? { sshHostKeySha256: pin } : {}),
      });
    });
    await this.audit.record({
      actor, action: 'physical.server.test-connection', target: { type: TARGET, id: server.id },
      outcome: outcome.ok ? 'success' : 'failure', correlationId,
      details: {
        runId: run.id, osFamily, connectionStatus,
        ...(outcome.ok ? { elevated: outcome.elevated } : { errorType: outcome.errorType }),
        ...(!outcome.ok && outcome.observedFingerprint ? { observedFingerprint: outcome.observedFingerprint, pinnedFingerprint: server.sshHostKeySha256 } : {}),
      },
    });
    if (pin) await this.recordPinned(server, pin, run.id, user, correlationId);

    return outcome.ok
      ? { ok: true, runId: run.id, connectionStatus, hostname: outcome.hostname, osName: outcome.osName, elevated: outcome.elevated, hostKeyFingerprint: outcome.hostKeyFingerprint, hostKeyPinned: !!pin }
      : { ok: false, runId: run.id, connectionStatus, errorType: outcome.errorType, message: outcome.message, ...(outcome.observedFingerprint ? { hostKeyFingerprint: outcome.observedFingerprint } : {}) };
  }

  // ─── Discovery runs ─────────────────────────────────────────────────────

  /** Creates a queued run and enqueues IDs plus optional tenant scope, never credentials. */
  async enqueueDiscovery(serverId: string, trigger: Exclude<DiscoveryRunTrigger, 'test-connection'>, requester: Requester, correlationId?: string, tenantId?: string): Promise<{ runId: string }> {
    const server = await this.getEntity(serverId, tenantId);
    const run = await this.createQueuedRun(server, trigger, requester, correlationId);
    const data: PhysicalDiscoveryJobData = {
      runId: run.id,
      serverId: server.id,
      ...(server.tenantId ? { tenantId: server.tenantId } : {}),
    };
    try {
      await this.discoveryQueue.add(PHYSICAL_JOB_DISCOVER_SERVER, data, { ...PHYSICAL_DISCOVERY_JOB_OPTIONS, jobId: run.id });
    } catch (err) {
      this.logger.error(`Discovery run ${run.id} could not be queued: ${(err as Error)?.name ?? 'error'}`);
      await this.runRepo.update({ id: run.id }, { status: 'failed', finishedAt: new Date(), errorType: 'unknown', errorMessage: 'Discovery could not be queued' });
      await this.recordFinish(run.id, server, requester, 'failure', { status: 'failed', errorType: 'unknown', reason: 'queue-unavailable' }, correlationId);
      throw new ServiceUnavailableException('Discovery queue is not available');
    }
    this.logger.log(`Physical discovery run ${run.id} queued for server ${server.id} (${trigger})`);
    return { runId: run.id };
  }

  /**
   * Worker entry point: runs one queued discovery. Never throws for discovery failures; they are
   * recorded on the run and the server's status columns. Returns the final run.
   */
  async runDiscovery(runId: string, tenantId?: string): Promise<PhysicalDiscoveryRunView | null> {
    const run = await this.runRepo.findOne({ where: { id: runId, ...(tenantId ? { tenantId } : {}) } });
    if (!run) {
      this.logger.warn(`Discovery run ${runId} not found (server deleted?); job dropped`);
      return null;
    }
    if (run.status !== 'queued' && run.status !== 'running') {
      this.logger.warn(`Discovery run ${runId} is already ${run.status}; job ignored`);
      return toRunView(run);
    }
    const requester: Requester = run.actorId && run.actorId !== SCHEDULER_ACTOR_ID ? { sub: run.actorId } : SCHEDULER_ACTOR_ID;
    const effectiveTenantId = tenantId ?? run.tenantId ?? undefined;
    const server = await this.serverRepo.findOne({ where: { id: run.serverId, ...(effectiveTenantId ? { tenantId: effectiveTenantId } : {}) } });
    if (!server) return this.failRun(run, null, requester, 'unknown', 'Server no longer exists');

    const startedAt = new Date();
    await this.runRepo.update({ id: run.id }, { status: 'running', startedAt });
    run.status = 'running';
    run.startedAt = startedAt;

    if (!server.osFamily) return this.failRun(run, server, requester, 'unknown', 'Server has no osFamily; set it before discovery');
    if (!server.credentialId) return this.failRun(run, server, requester, 'unknown', 'Server has no credential; set credentialId before discovery');
    const osFamily = server.osFamily;

    let result: PhysicalDiscoveryResultV1;
    let observedHostKey: string | null = null;
    let resolved: ResolvedCredential | undefined;
    const secrets: (string | undefined)[] = [];
    try {
      // Secret resolved in-process right before connecting (audited as credential.resolve).
      resolved = await this.credentials.resolveSecret(server.credentialId, { actorId: SYSTEM_ACTOR, purpose: 'physical-discovery', correlationId: run.id, tenantId: server.tenantId ?? undefined }, CREDENTIAL_KINDS_FOR[osFamily]);
      secrets.push(resolved.secret, resolved.passphrase);
      const conn = this.buildAdapter(server, osFamily, resolved);
      try {
        result = await conn.adapter.discover();
        observedHostKey = conn.observedHostKey();
      } finally {
        conn.wipe();
      }
    } catch (err) {
      const f = this.failureFrom(err, secrets);
      return this.failRun(run, server, requester, f.errorType, f.message, f.observedFingerprint);
    } finally {
      if (resolved) { resolved.secret = ''; resolved.passphrase = undefined; }
    }

    const now = new Date();
    try {
      const outcome = await this.serverRepo.manager.transaction((m) => applyPhysicalDiscoveryResult(m, { server, runId: run.id, now, observedHostKey }, result));
      await this.recordFinish(run.id, server, requester, 'success', {
        status: outcome.status, diskCount: outcome.diskCount, findingsCount: outcome.findingsCount, blockerCount: outcome.blockerCount,
        warnings: outcome.warnings.length, scriptVersion: result.scriptVersion, rawOutputSha256: result.rawOutputSha256,
        collectedAsElevated: result.collectedAs?.elevated ?? null,
      });
      if (outcome.pinnedHostKey) await this.recordPinned(server, outcome.pinnedHostKey, run.id, requester);
      this.logger.log(`Physical discovery run ${run.id} ${outcome.status}: ${outcome.diskCount} disks, ${outcome.blockerCount} blockers, ${outcome.warnings.length} warnings`);
      return toRunView({
        ...run, status: outcome.status, finishedAt: now, errorType: null, errorMessage: null,
        scriptVersion: result.scriptVersion, schemaVersion: result.schemaVersion, rawOutputSha256: result.rawOutputSha256,
        diskCount: outcome.diskCount, findingsCount: outcome.findingsCount, blockerCount: outcome.blockerCount, warnings: outcome.warnings,
      } as StandaloneDiscoveryRunEntity);
    } catch (err) {
      // Never log the driver error itself: QueryFailedError carries bound parameters.
      this.logger.error(`Discovery run ${run.id}: inventory could not be stored (${pgCode(err) ?? (err as Error)?.name ?? 'error'})`);
      return this.failRun(run, server, requester, 'unknown', 'Inventory could not be stored; nothing was changed');
    }
  }

  async listRuns(serverId: string, limit = 50, tenantId?: string): Promise<PhysicalDiscoveryRunView[]> {
    await this.getEntity(serverId, tenantId);
    const rows = await this.runRepo.find({ where: { serverId, ...(tenantId ? { tenantId } : {}) }, order: { queuedAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
    return rows.map(toRunView);
  }

  async getRun(runId: string, tenantId?: string): Promise<PhysicalDiscoveryRunView> {
    const run = await this.runRepo.findOne({ where: { id: runId, ...(tenantId ? { tenantId } : {}) } });
    if (!run) throw new NotFoundException(`Discovery run ${runId} not found`);
    await this.getEntity(run.serverId, tenantId);
    return toRunView(run);
  }

  // ─── Scheduled re-sync ──────────────────────────────────────────────────

  /**
   * Enqueues a scheduled discovery for every discoverable server, except auth-failed ones (account
   * lockout), host-key-mismatch ones (ADR-013: never retried) and servers with a run in flight.
   */
  async enqueueScheduledResync(): Promise<PhysicalResyncSummary> {
    const servers = await this.serverRepo.find();
    const inFlight = await this.runRepo.find({ where: { status: In(['queued', 'running']) } });
    const busy = new Set(inFlight.map((r) => r.serverId));
    const summary: PhysicalResyncSummary = { enqueued: [], skippedAuthFailed: 0, skippedHostKeyMismatch: 0, skippedNotDiscoverable: 0, skippedBusy: 0, failed: 0 };
    for (const s of servers) {
      if (s.connectionStatus === 'auth-failed') { summary.skippedAuthFailed++; continue; }
      if (s.connectionStatus === 'host-key-mismatch') { summary.skippedHostKeyMismatch++; continue; }
      if (!s.osFamily || !s.credentialId) { summary.skippedNotDiscoverable++; continue; }
      if (busy.has(s.id)) { summary.skippedBusy++; continue; }
      try {
        const { runId } = await this.enqueueDiscovery(s.id, 'scheduled', SCHEDULER_ACTOR_ID);
        summary.enqueued.push(runId);
      } catch (err) {
        summary.failed++;
        this.logger.warn(`Scheduled re-sync of server ${s.id} not queued: ${(err as Error)?.message ?? 'error'}`);
      }
    }
    this.logger.log(`Scheduled physical re-sync: ${summary.enqueued.length} queued, ${summary.skippedAuthFailed} auth-failed, ${summary.skippedHostKeyMismatch} host-key-mismatch, ${summary.skippedNotDiscoverable} not discoverable, ${summary.skippedBusy} busy`);
    return summary;
  }

  // ─── Internal snapshot (M5 planners) ────────────────────────────────────

  async getServerSnapshot(id: string, tenantId?: string): Promise<PhysicalServerSnapshot> {
    return { capturedAt: new Date(), server: await this.getServerDetail(id, tenantId) };
  }

  // ─── Legacy (deprecated, one release) ───────────────────────────────────

  /**
   * @deprecated POST /standalone-inventory?migrationProjectId= — manual upsert of a server record.
   * Finds by (projectId, hostname), then by lower(address); new rows get `address = fqdn ?? hostname`.
   */
  async upsert(migrationProjectId: string, data: UpsertStandaloneServerDto, user?: AuditJwtLike, tenantId?: string): Promise<StandaloneServerEntity> {
    await this.assertTenantProject(migrationProjectId, tenantId);
    // Two layers of defense against mass assignment: `data` is a whitelisted DTO (no id /
    // migrationProjectId / timestamps), and only the explicit fields below are copied, so even a
    // direct caller cannot overwrite identity or ownership; migrationProjectId comes from the parameter.
    const address = String(data.fqdn ?? data.hostname).trim();
    let server = await this.serverRepo.findOne({ where: { migrationProjectId, hostname: data.hostname, ...(tenantId ? { tenantId } : {}) } });
    if (!server) server = await this.findByAddress(migrationProjectId, address, tenantId);
    const isNew = !server;
    if (!server) server = this.serverRepo.create({ migrationProjectId, tenantId: tenantId ?? null, hostname: data.hostname, address });

    server.hostname = data.hostname;
    server.fqdn = data.fqdn;
    server.ipAddresses = data.ipAddresses ?? server.ipAddresses ?? [];
    server.macAddresses = data.macAddresses ?? server.macAddresses ?? [];
    server.osType = data.osType ?? server.osType;
    // Only fill a missing family: never flip the family of a registered server (its credential kind depends on it).
    if (!server.osFamily && (data.osType === 'windows' || data.osType === 'linux')) server.osFamily = data.osType;
    server.osName = data.osName ?? server.osName ?? null;
    server.osVersion = data.osVersion ?? server.osVersion ?? null;
    server.osBuild = data.osBuild;
    server.cpuModel = data.cpuModel ?? server.cpuModel ?? null;
    server.cpuCores = data.cpuCores ?? server.cpuCores ?? null;
    server.cpuLogicalProcessors = data.cpuLogicalProcessors ?? server.cpuLogicalProcessors ?? null;
    server.totalRamGb = data.totalRamGb ?? server.totalRamGb ?? null;
    server.totalDiskGb = data.totalDiskGb ?? server.totalDiskGb ?? null;
    server.disks = data.disks ?? server.disks ?? [];
    server.networkInterfaces = data.networkInterfaces ?? server.networkInterfaces ?? [];
    server.windowsRoles = data.windowsRoles ?? server.windowsRoles ?? [];
    server.windowsFeatures = data.windowsFeatures ?? server.windowsFeatures ?? [];
    server.installedSoftware = data.installedSoftware ?? server.installedSoftware ?? [];
    server.runningServices = data.runningServices ?? server.runningServices ?? [];
    server.scheduledTasks = data.scheduledTasks ?? server.scheduledTasks ?? [];
    server.certificates = data.certificates ?? server.certificates ?? [];
    server.localUsers = data.localUsers ?? server.localUsers ?? [];
    server.localGroups = data.localGroups ?? server.localGroups ?? [];
    server.networkShares = data.networkShares ?? server.networkShares ?? [];
    server.printers = data.printers ?? server.printers ?? [];
    server.iisConfig = data.iisConfig;
    server.sqlInstances = data.sqlInstances ?? server.sqlInstances ?? [];
    server.domain = data.domain;
    // NULL = unknown; never an invented `false`.
    server.domainJoined = data.domainJoined ?? server.domainJoined ?? null;
    server.metadata = data.metadata ?? server.metadata ?? {};
    server.discoveredAt = new Date();

    const actor: AuditActor = user ? auditActorFromJwt(user) : { id: 'unknown' };
    const action = isNew ? 'physical.server.create' : 'physical.server.update';
    let saved: StandaloneServerEntity;
    try {
      saved = await this.serverRepo.save(server);
    } catch (err) {
      throw await this.mapWriteError(err, address, (reason) => this.audit.record({
        actor, action, target: { type: TARGET, ...(server!.id ? { id: server!.id } : {}) }, outcome: 'failure', details: { reason, legacy: true },
      }));
    }
    await this.audit.record({
      actor, action, target: { type: TARGET, id: saved.id }, outcome: 'success',
      details: { legacy: true, migrationProjectId, hostname: saved.hostname, address: saved.address },
    });
    this.logger.log(`Standalone server upserted (legacy): ${saved.hostname}`);
    return saved;
  }

  /** @deprecated GET /standalone-inventory?migrationProjectId=&osType= */
  async getServers(migrationProjectId: string, osType?: string, tenantId?: string): Promise<StandaloneServerEntity[]> {
    await this.assertTenantProject(migrationProjectId, tenantId);
    const where: Record<string, string> = { migrationProjectId };
    if (osType) where['osType'] = osType;
    if (tenantId) where['tenantId'] = tenantId;
    return this.serverRepo.find({ where, order: { hostname: 'ASC' } });
  }

  /** @deprecated GET /standalone-inventory/:id (raw record). */
  async getServer(id: string, tenantId?: string): Promise<StandaloneServerEntity> {
    const server = await this.serverRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!server) throw new NotFoundException(`Server ${id} not found`);
    return server;
  }

  /** @deprecated DELETE /standalone-inventory/:id — audited inventory-only delete; a missing id is not an error (legacy behaviour). */
  async deleteServer(id: string, user?: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<void> {
    try {
      await this.removeServer(id, user ?? { sub: 'unknown' }, correlationId, tenantId);
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
  }

  /** @deprecated GET /standalone-inventory/summary. Unknown (NULL) numbers count as 0. */
  async getInventorySummary(migrationProjectId: string, tenantId?: string): Promise<{
    total: number;
    windows: number;
    linux: number;
    domainJoined: number;
    topRoles: string[];
    totalCpuCores: number;
    totalRamGb: number;
    totalDiskGb: number;
  }> {
    const servers = await this.getServers(migrationProjectId, undefined, tenantId);
    const roleCounts: Record<string, number> = {};
    servers.forEach((s) => (s.windowsRoles ?? []).forEach((r) => { roleCounts[r] = (roleCounts[r] ?? 0) + 1; }));
    const topRoles = Object.entries(roleCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([r]) => r);
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      total: servers.length,
      windows: servers.filter((s) => (s.osFamily ?? s.osType) === 'windows').length,
      linux: servers.filter((s) => (s.osFamily ?? s.osType) === 'linux').length,
      domainJoined: servers.filter((s) => s.domainJoined === true).length,
      topRoles,
      totalCpuCores: servers.reduce((sum, s) => sum + (num(s.cpuCores) ?? 0), 0),
      totalRamGb: round(servers.reduce((sum, s) => sum + (num(s.totalRamGb) ?? 0), 0)),
      totalDiskGb: round(servers.reduce((sum, s) => sum + (num(s.totalDiskGb) ?? 0), 0)),
    };
  }

  // ─── internals ──────────────────────────────────────────────────────────

  /**
   * One adapter for one connection. The secret lives only in the adapter options for the duration of
   * the call; `wipe()` blanks it afterwards.
   */
  private buildAdapter(server: StandaloneServerEntity, osFamily: PhysicalOsFamily, c: ResolvedCredential, timeoutMs?: number): {
    adapter: PhysicalInventoryAdapterLike; wipe: () => void; observedHostKey: () => string | null;
  } {
    const allowLoopback = inventoryAllowLoopback();
    if (osFamily === 'windows') {
      const credentials = { username: c.username, password: c.secret, domain: c.domain ?? undefined };
      const options: WindowsInventoryAdapterOptions = {
        address: server.address,
        credentials,
        port: server.port ?? undefined,
        winrmScheme: server.winrmScheme,
        verifyCert: server.verifyCert,
        allowLoopback,
        ...(timeoutMs ? { timeoutSeconds: Math.ceil(timeoutMs / 1000), commandTimeoutSeconds: Math.ceil(timeoutMs / 1000) } : {}),
      };
      return { adapter: this.adapters.windows(options), wipe: () => { credentials.password = ''; }, observedHostKey: () => null };
    }
    const credentials: SshCredentials = c.kind === 'ssh-key'
      ? { username: c.username, privateKey: c.secret, ...(c.passphrase ? { passphrase: c.passphrase } : {}) }
      : { username: c.username, password: c.secret };
    const options: LinuxInventoryAdapterOptions = {
      host: server.address,
      port: server.port ?? undefined,
      credentials,
      expectedHostKeyFingerprint: server.sshHostKeySha256 ?? null,
      useSudo: server.useSudo,
      allowLoopback,
      ...(timeoutMs ? { connectTimeoutMs: timeoutMs, commandTimeoutMs: timeoutMs } : {}),
    };
    const adapter: LinuxInventoryAdapterLike = this.adapters.linux(options);
    return {
      adapter,
      wipe: () => {
        if (credentials.password !== undefined) credentials.password = '';
        if (credentials.privateKey !== undefined) credentials.privateKey = '';
        if (credentials.passphrase !== undefined) credentials.passphrase = '';
      },
      observedHostKey: () => adapter.lastHostKeyFingerprint ?? null,
    };
  }

  private async createQueuedRun(server: StandaloneServerEntity, trigger: Exclude<DiscoveryRunTrigger, 'test-connection'>, requester: Requester, correlationId?: string): Promise<StandaloneDiscoveryRunEntity> {
    this.requireDiscoverable(server);
    const actorId = requester === SCHEDULER_ACTOR_ID ? SCHEDULER_ACTOR_ID : requester.sub;
    const run = await this.runRepo.save(this.runRepo.create({
      migrationProjectId: server.migrationProjectId, tenantId: server.tenantId, serverId: server.id, trigger, status: 'queued', actorId,
      queuedAt: new Date(), warnings: [],
    }));
    await this.audit.record({
      actor: actorOf(requester), action: 'physical.discovery.start', target: { type: TARGET, id: server.id }, outcome: 'success', correlationId,
      details: { runId: run.id, trigger, migrationProjectId: server.migrationProjectId, osFamily: server.osFamily },
    });
    return run;
  }

  /** Fail only a still-running run when Bull reports that its worker was lost. */
  async markRunFailedAfterWorkerLoss(runId: string, tenantId?: string): Promise<void> {
    if (tenantId) {
      const run = await this.runRepo.findOne({ where: { id: runId } });
      if (!run || !(await this.serverRepo.findOne({ where: { id: run.serverId, tenantId } }))) return;
    }
    await this.runRepo.update(
      { id: runId, status: 'running' },
      { status: 'failed', finishedAt: new Date(), errorType: 'unknown', errorMessage: 'Discovery worker stalled or was lost before completion' },
    );
  }

  /**
   * Recover runs left behind by a process crash before Bull emitted a terminal event.
   * The conditional update keeps a concurrent worker from being overwritten.
   */
  async recoverStaleRuns(graceMs = 5 * 60 * 1000): Promise<number> {
    const cutoff = Date.now() - Math.max(0, graceMs);
    const candidates = await this.runRepo.find({ where: { status: 'running' } });
    let recovered = 0;
    for (const run of candidates) {
      if (!run.startedAt || run.startedAt.getTime() > cutoff) continue;
      const result = await this.runRepo.update(
        { id: run.id, status: 'running' },
        { status: 'failed', finishedAt: new Date(), errorType: 'unknown', errorMessage: 'Discovery worker crashed or was restarted before completion' },
      );
      recovered += result.affected ?? 0;
    }
    return recovered;
  }

  private async failRun(
    run: StandaloneDiscoveryRunEntity, server: StandaloneServerEntity | null, requester: Requester,
    errorType: DiscoveryErrorType, message: string, observedFingerprint?: string | null,
  ): Promise<PhysicalDiscoveryRunView> {
    const now = new Date();
    const runPatch = { status: 'failed' as const, finishedAt: now, errorType, errorMessage: message };
    // Inventory is untouched on failure: only the run and the server's status columns change.
    await this.serverRepo.manager.transaction(async (m) => {
      await m.update(StandaloneDiscoveryRunEntity, { id: run.id }, runPatch);
      if (server) {
        await m.update(StandaloneServerEntity, { id: server.id }, {
          connectionStatus: physicalConnectionStatusFor(errorType), lastErrorType: errorType, lastErrorMessage: message, lastAttemptAt: now,
        });
      }
    });
    if (server) {
      await this.recordFinish(run.id, server, requester, 'failure', {
        status: 'failed', errorType,
        ...(observedFingerprint ? { observedFingerprint, pinnedFingerprint: server.sshHostKeySha256 } : {}),
      });
    }
    this.logger.warn(`Physical discovery run ${run.id} failed (${errorType})`);
    return toRunView({ ...run, ...runPatch } as StandaloneDiscoveryRunEntity);
  }

  private recordFinish(runId: string, server: StandaloneServerEntity, requester: Requester, outcome: 'success' | 'failure', details: Record<string, unknown>, correlationId?: string): Promise<unknown> {
    return this.audit.record({
      actor: actorOf(requester), action: 'physical.discovery.finish', target: { type: TARGET, id: server.id }, outcome, correlationId: correlationId ?? runId,
      details: { runId, ...details },
    });
  }

  private recordPinned(server: StandaloneServerEntity, fingerprint: string, runId: string, requester: Requester, correlationId?: string): Promise<unknown> {
    this.logger.log(`Physical server ${server.id}: SSH host key pinned on first use (${fingerprint})`);
    return this.audit.record({
      actor: actorOf(requester), action: 'physical.server.host-key-pinned', target: { type: TARGET, id: server.id }, outcome: 'success',
      correlationId: correlationId ?? runId, details: { runId, fingerprint, address: server.address, trust: 'first-use' },
    });
  }

  private failureFrom(err: unknown, secrets: (string | undefined)[]): Failure {
    if (err instanceof NotFoundException || err instanceof BadRequestException) {
      return { ok: false, errorType: 'unknown', message: 'Credential could not be resolved (missing or of the wrong kind for this OS family)' };
    }
    if ((err as Error)?.name === 'CredentialResolutionError') {
      return { ok: false, errorType: 'unknown', message: 'Credential could not be resolved' };
    }
    const errorType = discoveryErrorTypeOf(err);
    let message = errorType === 'unknown'
      ? `Unexpected discovery error (${(err as Error)?.name ?? 'error'})`
      : sanitizeErrorMessage((err as Error)?.message ?? String(err), secrets);
    let observedFingerprint: string | null = null;
    if (errorType === 'host-key-mismatch') {
      // The observed fingerprint is public (ADR-013) and is what an admin compares before a reset.
      observedFingerprint = (err as { observedFingerprint?: string | null }).observedFingerprint ?? null;
      if (observedFingerprint && !message.includes(observedFingerprint)) message = sanitizeErrorMessage(`${message} (observed ${observedFingerprint})`, secrets);
    }
    return { ok: false, errorType, message, observedFingerprint };
  }

  private async withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimeoutError(`Connection test timed out after ${ms} ms`)), ms); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async getEntity(id: string, tenantId?: string): Promise<StandaloneServerEntity> {
    const server = await this.serverRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!server) throw new NotFoundException(`Physical server ${id} not found`);
    return server;
  }

  /** 409 for rows that cannot be connected to (legacy rows without osFamily / credential). */
  private requireDiscoverable(server: StandaloneServerEntity): { osFamily: PhysicalOsFamily; credentialId: string } {
    if (!server.osFamily) throw new ConflictException('Server has no osFamily (legacy record); it cannot be discovered');
    if (!server.credentialId) throw new ConflictException('Server has no credential; set credentialId first');
    return { osFamily: server.osFamily, credentialId: server.credentialId };
  }

  /** Metadata only (no decryption): must exist (404) and match the OS family (400). */
  private async assertCredentialKind(credentialId: string, osFamily: PhysicalOsFamily | null, tenantId?: string): Promise<void> {
    const credential = await this.credentials.get(credentialId, tenantId);
    const allowed = osFamily ? CREDENTIAL_KINDS_FOR[osFamily] : [...CREDENTIAL_KINDS_FOR.windows, ...CREDENTIAL_KINDS_FOR.linux];
    if (!(allowed as readonly string[]).includes(credential.kind)) {
      throw new BadRequestException(`Credential ${credentialId} has kind ${credential.kind}; ${osFamily ?? 'physical'} servers need kind ${allowed.join(' or ')}`);
    }
  }

  private async assertTenantProject(projectId: string, tenantId?: string): Promise<void> {
    if (!tenantId) return;
    // Tenant-scoped physical inventory must fail closed if the ownership
    // boundary was not wired. The dependency is optional only for legacy unit
    // harnesses; production composition supplies MigrationProjectService.
    if (!this.projects) throw new ServiceUnavailableException('Tenant ownership validation is unavailable');
    await this.projects.findOne(projectId, tenantId);
  }

  /**
   * Case-insensitive lookup matching the expression index UQ_standalone_servers_project_address
   * (migrationProjectId, lower(address)). Projects hold few servers, so filtering in memory is fine.
   */
  private async findByAddress(migrationProjectId: string, address: string, tenantId?: string): Promise<StandaloneServerEntity | null> {
    const needle = address.trim().toLowerCase();
    const rows = await this.serverRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) } });
    return rows.find((s) => (s.address ?? '').toLowerCase() === needle) ?? null;
  }

  private async mapWriteError(err: unknown, address: string, auditFail: (reason: string) => Promise<unknown>): Promise<Error> {
    const code = pgCode(err);
    if (code === PG_UNIQUE_VIOLATION) {
      await auditFail('duplicate-address');
      return new ConflictException(`Server ${address} is already registered in this project`);
    }
    if (code === PG_FK_VIOLATION) {
      await auditFail('credential-missing');
      return new BadRequestException('credentialId does not reference an existing credential');
    }
    // Never rethrow the driver error: QueryFailedError carries the bound parameters.
    this.logger.error(`Physical server write failed: ${code ?? (err as Error)?.name ?? 'unknown'}`);
    await auditFail('store-failed');
    return new ServiceUnavailableException('Server could not be stored');
  }
}
