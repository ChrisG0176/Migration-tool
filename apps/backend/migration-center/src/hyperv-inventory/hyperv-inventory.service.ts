// ProWinTech Migration Suite — migration-center — Hyper-V inventory service (M1-06)
//
// Host registration, connection tests, queued discovery runs and the stable inventory sync
// (ADR-012, IMPLEMENTATION_PLAN §4/§4a). Discovery is read-only on the host (ADR-009): this
// service never sends anything but the adapter's read-only scripts, and deleting a host only
// removes inventory records here.
import {
  BadRequestException,
  ConflictException,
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
import { AuditService, auditActorFromJwt, type AuditJwtLike } from '@pwt-ms/audit';
import { checkTargetAddress, HyperVAdapter, discoveryErrorTypeOf, type HyperVCredentials } from '@pwt-ms/discovery-adapters';
import type {
  DiscoveryErrorType, DiscoveryRunTrigger, HyperVConnectionStatus, HyperVDiscoveryResultV1,
} from '@pwt-ms/types';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './entities/hyperv-cluster.entity';
import { HyperVSwitchEntity } from './entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from './entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from './entities/hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from './entities/hyperv-discovery-run.entity';
import { CredentialsService } from '../credentials/credentials.service';
import { MigrationProjectService } from '../migration-project/migration-project.service';
import type { ResolvedCredential } from '../credentials/credentials.types';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';
import { ListHyperVVmsQueryDto, RegisterHyperVHostDto, UpdateHyperVHostDto } from './dto/host.dto';
import {
  HYPERV_ADAPTER,
  HYPERV_DISCOVERY_JOB_OPTIONS,
  HYPERV_DISCOVERY_QUEUE,
  HYPERV_JOB_DISCOVER_HOST,
  HYPERV_TEST_CONNECTION_TIMEOUT_MS,
  SCHEDULER_ACTOR_ID,
  connectionStatusFor,
  defaultWinRmPort,
  type HyperVDiscoveryJobData,
} from './hyperv-inventory.constants';
import { applyDiscoveryResult, type DiscoveryWarning } from './hyperv-inventory.sync';
import {
  diskAggregates, toDiskView, toHostView, toNicView, toRunView, toSwitchView, toVmView,
  type HyperVDiscoveryRunView, type HyperVHostView, type HyperVSwitchView,
  type HyperVVmDetailView, type HyperVVmListItemView,
} from './hyperv-inventory.views';

export type { HyperVDiscoveryJobData } from './hyperv-inventory.constants';

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const MAX_ERROR_MESSAGE = 1000;

/** Who triggered something: a JWT user, or the scheduler. */
export type Requester = AuditJwtLike | typeof SCHEDULER_ACTOR_ID;

export interface TestConnectionResponse {
  ok: boolean;
  runId: string;
  connectionStatus: HyperVConnectionStatus;
  errorType?: DiscoveryErrorType;
  message?: string;
  hostname?: string | null;
  hypervVersion?: string | null;
}

export interface ResyncSummary {
  enqueued: string[];
  skippedAuthFailed: number;
  skippedNoCredential: number;
  skippedBusy: number;
  failed: number;
}

export interface HostSnapshot {
  capturedAt: Date;
  host: HyperVHostView;
  switches: HyperVSwitchView[];
  vms: HyperVVmDetailView[];
}

export interface VmSnapshot {
  capturedAt: Date;
  host: HyperVHostView;
  vm: HyperVVmDetailView;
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

class TimeoutError extends Error {
  readonly errorType = 'timeout' as const;
}

@Injectable()
export class HyperVInventoryService {
  private readonly logger = new Logger(HyperVInventoryService.name);
  /** Overridable in tests; the contract value is 30 s. */
  testConnectionTimeoutMs = HYPERV_TEST_CONNECTION_TIMEOUT_MS;

  constructor(
    @InjectRepository(HyperVHostEntity) private readonly hostRepo: Repository<HyperVHostEntity>,
    @InjectRepository(HyperVVMEntity) private readonly vmRepo: Repository<HyperVVMEntity>,
    @InjectRepository(HyperVClusterEntity) private readonly clusterRepo: Repository<HyperVClusterEntity>,
    @InjectRepository(HyperVSwitchEntity) private readonly switchRepo: Repository<HyperVSwitchEntity>,
    @InjectRepository(HyperVVmDiskEntity) private readonly diskRepo: Repository<HyperVVmDiskEntity>,
    @InjectRepository(HyperVVmNicEntity) private readonly nicRepo: Repository<HyperVVmNicEntity>,
    @InjectRepository(HyperVDiscoveryRunEntity) private readonly runRepo: Repository<HyperVDiscoveryRunEntity>,
    @InjectQueue(HYPERV_DISCOVERY_QUEUE) private readonly discoveryQueue: Queue,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
    @Inject(HYPERV_ADAPTER) private readonly adapter: HyperVAdapter,
    @Optional() private readonly projects?: MigrationProjectService,
  ) {}

  // ─── Hosts ────────────────────────────────────────────────────────────────

  async registerHost(dto: RegisterHyperVHostDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<HyperVHostView> {
    const actor = auditActorFromJwt(user);
    await this.assertTenantProject(dto.migrationProjectId, tenantId);
    const address = dto.address.trim();
    const target = checkTargetAddress(address, { allowLoopback: process.env.PWT_MS_INVENTORY_ALLOW_LOOPBACK === 'true' });
    if (!target.ok) throw new BadRequestException(`address ${address} is not a permitted inventory target: ${target.reason}`);
    const auditFail = (reason: string) => this.audit.record({
      actor, action: 'hyperv.host.register', target: { type: 'hyperv-host' }, outcome: 'failure', correlationId,
      details: { reason, migrationProjectId: dto.migrationProjectId, address },
    });

    try {
      await this.assertWinRmCredential(dto.credentialId, tenantId);
    } catch (err) {
      await auditFail('credential-invalid');
      throw err;
    }
    if (await this.findHostByAddress(dto.migrationProjectId, address, tenantId)) {
      await auditFail('duplicate-address');
      throw new ConflictException(`Host ${address} is already registered in this project`);
    }

    const scheme = dto.winrmScheme ?? 'https';
    const entity = this.hostRepo.create({
      migrationProjectId: dto.migrationProjectId,
      tenantId: tenantId ?? null,
      address,
      role: dto.role,
      credentialId: dto.credentialId,
      winrmScheme: scheme,
      winrmPort: dto.winrmPort ?? defaultWinRmPort(scheme),
      verifyCert: dto.verifyCert ?? true,
      connectionStatus: 'unknown',
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastErrorType: null,
      lastErrorMessage: null,
      lastRunId: null,
      capabilities: {},
      storagePools: [],
      discoveredAt: null,
      metadata: {},
    });
    let saved: HyperVHostEntity;
    try {
      saved = await this.hostRepo.save(entity);
    } catch (err) {
      throw await this.mapWriteError(err, address, auditFail);
    }
    await this.audit.record({
      actor, action: 'hyperv.host.register', target: { type: 'hyperv-host', id: saved.id }, outcome: 'success', correlationId,
      details: { migrationProjectId: saved.migrationProjectId, address, role: saved.role, credentialId: saved.credentialId, winrmScheme: saved.winrmScheme, winrmPort: saved.winrmPort, verifyCert: saved.verifyCert },
    });
    this.logger.log(`Hyper-V host ${saved.id} registered (${address}, role=${saved.role})`);
    return this.hostView(saved);
  }

  async listHosts(migrationProjectId?: string, tenantId?: string): Promise<HyperVHostView[]> {
    const rows = await this.hostRepo.find({
      where: { ...(migrationProjectId ? { migrationProjectId } : {}), ...(tenantId ? { tenantId } : {}) },
      order: { address: 'ASC' },
    });
    return this.hostViews(rows);
  }

  async getHost(id: string, tenantId?: string): Promise<HyperVHostView> {
    return this.hostView(await this.getHostEntity(id, tenantId));
  }

  async updateHost(id: string, dto: UpdateHyperVHostDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<HyperVHostView> {
    const actor = auditActorFromJwt(user);
    const host = await this.getHostEntity(id, tenantId);
    const auditFail = (reason: string) => this.audit.record({
      actor, action: 'hyperv.host.update', target: { type: 'hyperv-host', id }, outcome: 'failure', correlationId, details: { reason },
    });
    const patch: QueryDeepPartialEntity<HyperVHostEntity> = {};

    if (dto.address !== undefined && dto.address.trim() !== host.address) {
      const address = dto.address.trim();
      const target = checkTargetAddress(address, { allowLoopback: process.env.PWT_MS_INVENTORY_ALLOW_LOOPBACK === 'true' });
      if (!target.ok) throw new BadRequestException(`address ${address} is not a permitted inventory target: ${target.reason}`);
      const other = await this.findHostByAddress(host.migrationProjectId, address, tenantId);
      if (other && other.id !== id) {
        await auditFail('duplicate-address');
        throw new ConflictException(`Host ${address} is already registered in this project`);
      }
      patch.address = address;
    }
    if (dto.credentialId !== undefined && dto.credentialId !== host.credentialId) {
      try {
        await this.assertWinRmCredential(dto.credentialId, tenantId);
      } catch (err) {
        await auditFail('credential-invalid');
        throw err;
      }
      patch.credentialId = dto.credentialId;
    }
    if (dto.role !== undefined && dto.role !== host.role) patch.role = dto.role;
    if (dto.winrmScheme !== undefined && dto.winrmScheme !== host.winrmScheme) {
      patch.winrmScheme = dto.winrmScheme;
      // Follow the scheme's default port unless the caller set one or the old port was custom.
      if (dto.winrmPort === undefined && host.winrmPort === defaultWinRmPort(host.winrmScheme)) {
        patch.winrmPort = defaultWinRmPort(dto.winrmScheme);
      }
    }
    if (dto.winrmPort !== undefined && dto.winrmPort !== host.winrmPort) patch.winrmPort = dto.winrmPort;
    if (dto.verifyCert !== undefined && dto.verifyCert !== host.verifyCert) patch.verifyCert = dto.verifyCert;

    const connectionChanged = ['address', 'credentialId', 'winrmScheme', 'winrmPort', 'verifyCert'].some((k) => k in patch);
    if (connectionChanged) {
      // The old status says nothing about the new settings.
      Object.assign(patch, { connectionStatus: 'unknown', lastErrorType: null, lastErrorMessage: null });
    }
    if (Object.keys(patch).length === 0) return this.hostView(host);

    try {
      await this.hostRepo.update({ id }, patch);
    } catch (err) {
      throw await this.mapWriteError(err, (patch.address as string | undefined) ?? host.address, auditFail);
    }
    await this.audit.record({
      actor, action: 'hyperv.host.update', target: { type: 'hyperv-host', id }, outcome: 'success', correlationId,
      details: { changed: Object.keys(patch).filter((k) => !['connectionStatus', 'lastErrorType', 'lastErrorMessage'].includes(k)) },
    });
    return this.hostView(await this.getHostEntity(id, tenantId));
  }

  /** Removes the host's inventory records (VMs, disks, NICs, switches, runs cascade). Nothing on the host is touched. */
  async deleteHost(id: string, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<void> {
    const actor = auditActorFromJwt(user);
    const host = await this.hostRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!host) {
      await this.audit.record({ actor, action: 'hyperv.host.delete', target: { type: 'hyperv-host', id }, outcome: 'failure', correlationId, details: { reason: 'not-found' } });
      throw new NotFoundException(`Hyper-V host ${id} not found`);
    }
    const vmCount = await this.vmRepo.count({ where: { hostId: id } });
    try {
      await this.hostRepo.delete({ id });
    } catch (err) {
      if (pgCode(err) === PG_FK_VIOLATION) {
        await this.audit.record({ actor, action: 'hyperv.host.delete', target: { type: 'hyperv-host', id }, outcome: 'failure', correlationId, details: { reason: 'referenced' } });
        throw new ConflictException('Hyper-V host is still referenced by other records');
      }
      throw err;
    }
    await this.audit.record({
      actor, action: 'hyperv.host.delete', target: { type: 'hyperv-host', id }, outcome: 'success', correlationId,
      details: { migrationProjectId: host.migrationProjectId, address: host.address, inventoryVmRowsRemoved: vmCount, scope: 'inventory-only' },
    });
    this.logger.log(`Hyper-V host ${id} (${host.address}) removed from inventory`);
  }

  // ─── Test connection (synchronous) ──────────────────────────────────────

  async testConnection(id: string, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<TestConnectionResponse> {
    const actor = auditActorFromJwt(user);
    const host = await this.getHostEntity(id, tenantId);
    const credentialId = this.requireCredential(host);
    const startedAt = new Date();
    const run = await this.runRepo.save(this.runRepo.create({
      migrationProjectId: host.migrationProjectId, tenantId: host.tenantId, hostId: host.id, trigger: 'test-connection', status: 'running',
      actorId: user.sub, queuedAt: startedAt, startedAt, warnings: [],
    }));

    let outcome: { ok: true; hostname: string | null; hypervVersion: string | null } | { ok: false; errorType: DiscoveryErrorType; message: string };
    let resolved: ResolvedCredential | undefined;
    try {
      resolved = await this.credentials.resolveSecret(credentialId, { actorId: 'system:migration-center', purpose: 'hyperv-test-connection', correlationId: run.id, tenantId: host.tenantId ?? undefined }, ['winrm']);
      const creds = this.toAdapterCredentials(host, resolved);
      try {
        outcome = await this.withTimeout(
          this.adapter.testConnection(host.address, creds, { timeoutSeconds: Math.ceil(this.testConnectionTimeoutMs / 1000), commandTimeoutSeconds: Math.ceil(this.testConnectionTimeoutMs / 1000) }),
          this.testConnectionTimeoutMs,
        );
      } finally {
        creds.password = '';
      }
      if (!outcome.ok) outcome = { ...outcome, message: sanitizeErrorMessage(outcome.message, [resolved.secret]) };
    } catch (err) {
      outcome = this.failureFrom(err, resolved?.secret);
    } finally {
      if (resolved) resolved.secret = '';
    }

    const now = new Date();
    const connectionStatus: HyperVConnectionStatus = outcome.ok ? 'ok' : connectionStatusFor(outcome.errorType);
    await this.hostRepo.manager.transaction(async (m) => {
      await m.update(HyperVDiscoveryRunEntity, { id: run.id }, {
        status: outcome.ok ? 'succeeded' : 'failed', finishedAt: now,
        errorType: outcome.ok ? null : outcome.errorType, errorMessage: outcome.ok ? null : outcome.message,
      });
      await m.update(HyperVHostEntity, { id: host.id }, {
        connectionStatus, lastAttemptAt: now,
        lastErrorType: outcome.ok ? null : outcome.errorType, lastErrorMessage: outcome.ok ? null : outcome.message,
      });
    });
    await this.audit.record({
      actor, action: 'hyperv.host.test-connection', target: { type: 'hyperv-host', id: host.id },
      outcome: outcome.ok ? 'success' : 'failure', correlationId,
      details: { runId: run.id, connectionStatus, ...(outcome.ok ? {} : { errorType: outcome.errorType }) },
    });
    return outcome.ok
      ? { ok: true, runId: run.id, connectionStatus, hostname: outcome.hostname, hypervVersion: outcome.hypervVersion }
      : { ok: false, runId: run.id, connectionStatus, errorType: outcome.errorType, message: outcome.message };
  }

  // ─── Discovery runs ─────────────────────────────────────────────────────

  /** Creates a queued run and enqueues IDs plus optional tenant scope, never credentials. */
  async enqueueDiscovery(hostId: string, trigger: Exclude<DiscoveryRunTrigger, 'test-connection'>, requester: Requester, correlationId?: string, tenantId?: string): Promise<{ runId: string }> {
    const host = await this.getHostEntity(hostId, tenantId);
    const run = await this.createQueuedRun(host, trigger, requester, correlationId);
    const data: HyperVDiscoveryJobData = {
      runId: run.id,
      hostId: host.id,
      ...(host.tenantId ? { tenantId: host.tenantId } : {}),
    };
    try {
      await this.discoveryQueue.add(HYPERV_JOB_DISCOVER_HOST, data, { ...HYPERV_DISCOVERY_JOB_OPTIONS, jobId: run.id });
    } catch (err) {
      this.logger.error(`Discovery run ${run.id} could not be queued: ${(err as Error)?.name ?? 'error'}`);
      await this.runRepo.update({ id: run.id }, { status: 'failed', finishedAt: new Date(), errorType: 'unknown', errorMessage: 'Discovery could not be queued' });
      await this.recordFinish(run.id, host, requester, 'failure', { status: 'failed', errorType: 'unknown', reason: 'queue-unavailable' }, correlationId);
      throw new ServiceUnavailableException('Discovery queue is not available');
    }
    this.logger.log(`Hyper-V discovery run ${run.id} queued for host ${host.id} (${trigger})`);
    return { runId: run.id };
  }

  /**
   * Worker entry point: runs one queued discovery. Never throws for discovery failures; they are
   * recorded on the run and the host. Returns the final run.
   */
  async runDiscovery(runId: string, tenantId?: string): Promise<HyperVDiscoveryRunView | null> {
    const run = await this.runRepo.findOne({ where: { id: runId, ...(tenantId ? { tenantId } : {}) } });
    if (!run) {
      this.logger.warn(`Discovery run ${runId} not found (host deleted?); job dropped`);
      return null;
    }
    if (run.status !== 'queued' && run.status !== 'running') {
      this.logger.warn(`Discovery run ${runId} is already ${run.status}; job ignored`);
      return toRunView(run);
    }
    const requester: Requester = run.actorId && run.actorId !== SCHEDULER_ACTOR_ID ? { sub: run.actorId } : SCHEDULER_ACTOR_ID;
    const effectiveTenantId = tenantId ?? run.tenantId ?? undefined;
    const host = await this.hostRepo.findOne({ where: { id: run.hostId, ...(effectiveTenantId ? { tenantId: effectiveTenantId } : {}) } });
    if (!host) {
      return this.failRun(run, null, requester, 'unknown', 'Host no longer exists');
    }

    const startedAt = new Date();
    await this.runRepo.update({ id: run.id }, { status: 'running', startedAt });
    run.status = 'running';
    run.startedAt = startedAt;

    if (!host.credentialId) {
      return this.failRun(run, host, requester, 'unknown', 'Host has no credential; set credentialId before discovery');
    }

    let result: HyperVDiscoveryResultV1;
    let resolved: ResolvedCredential | undefined;
    try {
      // Secret resolved in-process right before connecting (audited as credential.resolve).
      resolved = await this.credentials.resolveSecret(host.credentialId, { actorId: 'system:migration-center', purpose: 'hyperv-discovery', correlationId: run.id, tenantId: host.tenantId ?? undefined }, ['winrm']);
      const creds = this.toAdapterCredentials(host, resolved);
      try {
        result = await this.adapter.discover(host.address, creds);
      } finally {
        creds.password = '';
      }
    } catch (err) {
      const f = this.failureFrom(err, resolved?.secret);
      return this.failRun(run, host, requester, f.errorType, f.message);
    } finally {
      if (resolved) resolved.secret = '';
    }

    const now = new Date();
    try {
      const final = await this.hostRepo.manager.transaction(async (m) => {
        const outcome = await applyDiscoveryResult(m, { host, runId: run.id, now }, result);
        const warnings: DiscoveryWarning[] = [...result.warnings, ...outcome.persistWarnings];
        const status = warnings.length > 0 ? 'partial' : 'succeeded';
        const patch = {
          status, finishedAt: now, errorType: null, errorMessage: null,
          scriptVersion: result.scriptVersion, schemaVersion: result.schemaVersion,
          rawOutputSha256: result.rawOutputSha256, vmCount: outcome.vmCount, warnings,
        } as const;
        await m.update(HyperVDiscoveryRunEntity, { id: run.id }, { ...patch, warnings: [...warnings] });
        return { patch, outcome };
      });
      await this.recordFinish(run.id, host, requester, 'success', {
        status: final.patch.status, vmCount: final.outcome.vmCount, warnings: final.patch.warnings.length,
        vmsInserted: final.outcome.vmsInserted, vmsUpdated: final.outcome.vmsUpdated, vmsMarkedMissing: final.outcome.vmsMarkedMissing,
        switchesDeleted: final.outcome.switchesDeleted, scriptVersion: result.scriptVersion, rawOutputSha256: result.rawOutputSha256,
      });
      this.logger.log(`Hyper-V discovery run ${run.id} ${final.patch.status}: ${final.outcome.vmCount} VMs, ${final.outcome.vmsMarkedMissing} marked missing`);
      return toRunView({ ...run, ...final.patch, warnings: [...final.patch.warnings] } as HyperVDiscoveryRunEntity);
    } catch (err) {
      // Never log the driver error itself: QueryFailedError carries bound parameters.
      this.logger.error(`Discovery run ${run.id}: inventory could not be stored (${pgCode(err) ?? (err as Error)?.name ?? 'error'})`);
      return this.failRun(run, host, requester, 'unknown', 'Inventory could not be stored; nothing was changed');
    }
  }

  async listRuns(hostId: string, limit = 50, tenantId?: string): Promise<HyperVDiscoveryRunView[]> {
    await this.getHostEntity(hostId, tenantId);
    const rows = await this.runRepo.find({ where: { hostId, ...(tenantId ? { tenantId } : {}) }, order: { queuedAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
    return rows.map(toRunView);
  }

  async getRun(runId: string, tenantId?: string): Promise<HyperVDiscoveryRunView> {
    const run = await this.runRepo.findOne({ where: { id: runId, ...(tenantId ? { tenantId } : {}) } });
    if (!run) throw new NotFoundException(`Discovery run ${runId} not found`);
    await this.getHostEntity(run.hostId, tenantId);
    return toRunView(run);
  }

  // ─── Scheduled re-sync ──────────────────────────────────────────────────

  /** Enqueues a scheduled discovery for every host except auth-failed ones (lockout) and hosts with a run in flight. */
  async enqueueScheduledResync(): Promise<ResyncSummary> {
    const hosts = await this.hostRepo.find();
    const inFlight = await this.runRepo.find({ where: { status: In(['queued', 'running']) } });
    const busy = new Set(inFlight.map((r) => r.hostId));
    const summary: ResyncSummary = { enqueued: [], skippedAuthFailed: 0, skippedNoCredential: 0, skippedBusy: 0, failed: 0 };
    for (const h of hosts) {
      if (h.connectionStatus === 'auth-failed') { summary.skippedAuthFailed++; continue; }
      if (!h.credentialId) { summary.skippedNoCredential++; continue; }
      if (busy.has(h.id)) { summary.skippedBusy++; continue; }
      try {
        const { runId } = await this.enqueueDiscovery(h.id, 'scheduled', SCHEDULER_ACTOR_ID);
        summary.enqueued.push(runId);
      } catch (err) {
        summary.failed++;
        this.logger.warn(`Scheduled re-sync of host ${h.id} not queued: ${(err as Error)?.message ?? 'error'}`);
      }
    }
    this.logger.log(`Scheduled Hyper-V re-sync: ${summary.enqueued.length} queued, ${summary.skippedAuthFailed} auth-failed skipped, ${summary.skippedBusy} busy, ${summary.skippedNoCredential} without credential`);
    return summary;
  }

  // ─── Inventory reads ────────────────────────────────────────────────────

  async listSwitches(hostId: string, tenantId?: string): Promise<HyperVSwitchView[]> {
    await this.getHostEntity(hostId, tenantId);
    const rows = await this.switchRepo.find({ where: { hostId }, order: { name: 'ASC' } });
    return rows.map(toSwitchView);
  }

  async listVms(q: ListHyperVVmsQueryDto, tenantId?: string): Promise<HyperVVmListItemView[]> {
    if (!q.hostId && !q.migrationProjectId) throw new BadRequestException('hostId or migrationProjectId is required');
    if (q.hostId) await this.getHostEntity(q.hostId, tenantId);
    const where: FindOptionsWhere<HyperVVMEntity> = {};
    if (q.hostId) where.hostId = q.hostId;
    if (q.migrationProjectId) {
      where.migrationProjectId = q.migrationProjectId;
      // VMs inherit tenant ownership from their host. When filtering by project
      // rather than host, constrain the child query to hosts visible to the
      // caller; otherwise a project-key lookup could cross tenant boundaries.
      if (tenantId) {
        const hosts = await this.hostRepo.find({ where: { migrationProjectId: q.migrationProjectId, tenantId } });
        if (hosts.length === 0) return [];
        where.hostId = In(hosts.map((host) => host.id));
      }
    }
    const presence = q.presence ?? 'present';
    if (presence !== 'all') where.presence = presence;
    const rows = await this.vmRepo.find({ where, order: { vmName: 'ASC' } });
    const disks = rows.length ? await this.diskRepo.find({ where: { vmId: In(rows.map((v) => v.id)) } }) : [];
    return rows.map((v) => ({ ...toVmView(v), ...diskAggregates(disks.filter((d) => d.vmId === v.id)) }));
  }

  async getVm(id: string, tenantId?: string): Promise<HyperVVmDetailView> {
    const vm = await this.vmRepo.findOne({ where: { id } });
    if (!vm) throw new NotFoundException(`Hyper-V VM ${id} not found`);
    await this.getHostEntity(vm.hostId, tenantId);
    const [detail] = await this.withChildren([vm]);
    return detail;
  }

  async getClusters(migrationProjectId: string, tenantId?: string): Promise<HyperVClusterEntity[]> {
    await this.assertTenantProject(migrationProjectId, tenantId);
    return this.clusterRepo.find({ where: { migrationProjectId }, order: { clusterName: 'ASC' } });
  }

  /** Internal snapshot for planners: host, switches and every VM (any presence) with disks/NICs. */
  async getHostSnapshot(id: string, tenantId?: string): Promise<HostSnapshot> {
    const host = await this.getHostEntity(id, tenantId);
    const [switches, vms] = await Promise.all([
      this.switchRepo.find({ where: { hostId: id }, order: { name: 'ASC' } }),
      this.vmRepo.find({ where: { hostId: id }, order: { vmName: 'ASC' } }),
    ]);
    return { capturedAt: new Date(), host: await this.hostView(host), switches: switches.map(toSwitchView), vms: await this.withChildren(vms) };
  }

  async getVmSnapshot(id: string, tenantId?: string): Promise<VmSnapshot> {
    const vm = await this.getVm(id, tenantId);
    const host = await this.getHostEntity(vm.hostId, tenantId);
    return { capturedAt: new Date(), host: await this.hostView(host), vm };
  }

  // ─── Legacy wrappers (deprecated, one release) ──────────────────────────

  /** @deprecated POST /discover: register (or update the connection settings of) the host, then queue discovery. */
  async legacyDiscover(dto: DiscoverHyperVDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<{ runId: string; hostId: string; jobId: string }> {
    const host = await this.legacyRegister(dto, user, correlationId, tenantId);
    const { runId } = await this.enqueueDiscovery(host.id, 'manual', user, correlationId, tenantId);
    return { runId, hostId: host.id, jobId: runId };
  }

  /** @deprecated POST /discover/sync: register if needed, then discover inline and return the finished run. */
  async legacyDiscoverSync(dto: DiscoverHyperVDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<{ hostId: string; run: HyperVDiscoveryRunView | null }> {
    const host = await this.legacyRegister(dto, user, correlationId, tenantId);
    const run = await this.createQueuedRun(await this.getHostEntity(host.id, tenantId), 'manual', user, correlationId);
    return { hostId: host.id, run: await this.runDiscovery(run.id) };
  }

  /** Fail only a still-running run when Bull reports that its worker was lost. */
  async markRunFailedAfterWorkerLoss(runId: string, tenantId?: string): Promise<void> {
    if (tenantId) {
      const run = await this.runRepo.findOne({ where: { id: runId } });
      if (!run || !(await this.hostRepo.findOne({ where: { id: run.hostId, tenantId } }))) return;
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

  // ─── internals ──────────────────────────────────────────────────────────

  private async legacyRegister(dto: DiscoverHyperVDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<HyperVHostView> {
    const existing = await this.findHostByAddress(dto.migrationProjectId, dto.host.trim(), tenantId);
    const verifyCert = dto.ignoreSslErrors === undefined ? undefined : !dto.ignoreSslErrors;
    if (existing) {
      return this.updateHost(existing.id, { credentialId: dto.credentialId, winrmScheme: dto.winrmScheme, winrmPort: dto.winrmPort, verifyCert }, user, correlationId, tenantId);
    }
    return this.registerHost({
      migrationProjectId: dto.migrationProjectId, address: dto.host, role: 'source', credentialId: dto.credentialId,
      winrmScheme: dto.winrmScheme, winrmPort: dto.winrmPort, verifyCert,
    }, user, correlationId, tenantId);
  }

  private async createQueuedRun(host: HyperVHostEntity, trigger: Exclude<DiscoveryRunTrigger, 'test-connection'>, requester: Requester, correlationId?: string): Promise<HyperVDiscoveryRunEntity> {
    this.requireCredential(host);
    const actorId = requester === SCHEDULER_ACTOR_ID ? SCHEDULER_ACTOR_ID : requester.sub;
    const run = await this.runRepo.save(this.runRepo.create({
      migrationProjectId: host.migrationProjectId, tenantId: host.tenantId, hostId: host.id, trigger, status: 'queued', actorId,
      queuedAt: new Date(), warnings: [],
    }));
    await this.audit.record({
      actor: requester === SCHEDULER_ACTOR_ID ? { id: SCHEDULER_ACTOR_ID } : auditActorFromJwt(requester),
      action: 'hyperv.discovery.start', target: { type: 'hyperv-host', id: host.id }, outcome: 'success', correlationId,
      details: { runId: run.id, trigger, migrationProjectId: host.migrationProjectId },
    });
    return run;
  }

  private async failRun(
    run: HyperVDiscoveryRunEntity, host: HyperVHostEntity | null, requester: Requester,
    errorType: DiscoveryErrorType, message: string,
  ): Promise<HyperVDiscoveryRunView> {
    const now = new Date();
    const runPatch = { status: 'failed' as const, finishedAt: now, errorType, errorMessage: message };
    // Inventory is untouched on failure: only the run and the host's status columns change.
    await this.hostRepo.manager.transaction(async (m) => {
      await m.update(HyperVDiscoveryRunEntity, { id: run.id }, runPatch);
      if (host) {
        await m.update(HyperVHostEntity, { id: host.id }, {
          connectionStatus: connectionStatusFor(errorType), lastErrorType: errorType, lastErrorMessage: message, lastAttemptAt: now,
        });
      }
    });
    if (host) await this.recordFinish(run.id, host, requester, 'failure', { status: 'failed', errorType });
    this.logger.warn(`Hyper-V discovery run ${run.id} failed (${errorType})`);
    return toRunView({ ...run, ...runPatch } as HyperVDiscoveryRunEntity);
  }

  private recordFinish(runId: string, host: HyperVHostEntity, requester: Requester, outcome: 'success' | 'failure', details: Record<string, unknown>, correlationId?: string): Promise<unknown> {
    return this.audit.record({
      actor: requester === SCHEDULER_ACTOR_ID ? { id: SCHEDULER_ACTOR_ID } : auditActorFromJwt(requester),
      action: 'hyperv.discovery.finish', target: { type: 'hyperv-host', id: host.id }, outcome, correlationId: correlationId ?? runId,
      details: { runId, ...details },
    });
  }

  private failureFrom(err: unknown, secret?: string): { ok: false; errorType: DiscoveryErrorType; message: string } {
    if (err instanceof NotFoundException || err instanceof BadRequestException) {
      return { ok: false, errorType: 'unknown', message: 'Credential could not be resolved (missing or not of kind winrm)' };
    }
    if ((err as Error)?.name === 'CredentialResolutionError') {
      return { ok: false, errorType: 'unknown', message: 'Credential could not be resolved' };
    }
    const errorType = discoveryErrorTypeOf(err);
    const message = errorType === 'unknown'
      ? `Unexpected discovery error (${(err as Error)?.name ?? 'error'})`
      : sanitizeErrorMessage((err as Error)?.message ?? String(err), [secret]);
    return { ok: false, errorType, message };
  }

  private toAdapterCredentials(host: HyperVHostEntity, c: ResolvedCredential): HyperVCredentials {
    return {
      username: c.username,
      password: c.secret,
      domain: c.domain ?? undefined,
      winrmScheme: host.winrmScheme,
      winrmPort: host.winrmPort,
      verifyCert: host.verifyCert,
    };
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

  private async withChildren(vms: HyperVVMEntity[]): Promise<HyperVVmDetailView[]> {
    if (vms.length === 0) return [];
    const ids = vms.map((v) => v.id);
    const [disks, nics] = await Promise.all([
      this.diskRepo.find({ where: { vmId: In(ids) }, order: { controllerType: 'ASC', controllerNumber: 'ASC', controllerLocation: 'ASC' } }),
      this.nicRepo.find({ where: { vmId: In(ids) }, order: { name: 'ASC' } }),
    ]);
    return vms.map((v) => ({
      ...toVmView(v),
      disks: disks.filter((d) => d.vmId === v.id).map(toDiskView),
      nics: nics.filter((n) => n.vmId === v.id).map(toNicView),
    }));
  }

  private async hostView(host: HyperVHostEntity): Promise<HyperVHostView> {
    return (await this.hostViews([host]))[0];
  }

  /** Host views with vmCount / runningVmCount computed from present hyperv_vms rows. */
  private async hostViews(hosts: HyperVHostEntity[]): Promise<HyperVHostView[]> {
    if (hosts.length === 0) return [];
    const vms = await this.vmRepo.find({ where: { hostId: In(hosts.map((h) => h.id)), presence: 'present' } });
    return hosts.map((h) => {
      const mine = vms.filter((v) => v.hostId === h.id);
      return toHostView(h, { vmCount: mine.length, runningVmCount: mine.filter((v) => v.state === 'running').length });
    });
  }

  private async getHostEntity(id: string, tenantId?: string): Promise<HyperVHostEntity> {
    const host = await this.hostRepo.findOne({ where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!host) throw new NotFoundException(`Hyper-V host ${id} not found`);
    return host;
  }

  private requireCredential(host: HyperVHostEntity): string {
    if (!host.credentialId) throw new BadRequestException('Host has no credential; set credentialId first');
    return host.credentialId;
  }

  /** Metadata only (no decryption): must exist (404) and be of kind winrm (400). */
  private async assertWinRmCredential(credentialId: string, tenantId?: string): Promise<void> {
    const credential = await this.credentials.get(credentialId, tenantId);
    if (credential.kind !== 'winrm') {
      throw new BadRequestException(`Credential ${credentialId} has kind ${credential.kind}; Hyper-V hosts need kind winrm`);
    }
  }

  private async assertTenantProject(projectId: string, tenantId?: string): Promise<void> {
    if (!tenantId) return;
    // Tenant-scoped inventory must never fall back to an unscoped project or
    // child-entity query when the ownership boundary was not wired correctly.
    // The dependency is optional only for legacy unit harnesses; production
    // composition imports MigrationProjectModule and always supplies it.
    if (!this.projects) throw new ServiceUnavailableException('Tenant ownership validation is unavailable');
    await this.projects.findOne(projectId, tenantId);
  }

  /**
   * Case-insensitive lookup matching the expression index UQ_hyperv_hosts_project_address
   * (migrationProjectId, lower(address)). Projects hold few hosts, so filtering in memory is fine.
   */
  private async findHostByAddress(migrationProjectId: string, address: string, tenantId?: string): Promise<HyperVHostEntity | null> {
    const needle = address.trim().toLowerCase();
    const rows = await this.hostRepo.find({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) } });
    return rows.find((h) => h.address.toLowerCase() === needle) ?? null;
  }

  private async mapWriteError(err: unknown, address: string, auditFail: (reason: string) => Promise<unknown>): Promise<Error> {
    const code = pgCode(err);
    if (code === PG_UNIQUE_VIOLATION) {
      await auditFail('duplicate-address');
      return new ConflictException(`Host ${address} is already registered in this project`);
    }
    if (code === PG_FK_VIOLATION) {
      await auditFail('credential-missing');
      return new BadRequestException('credentialId does not reference an existing credential');
    }
    // Never rethrow the driver error: QueryFailedError carries the bound parameters.
    this.logger.error(`Hyper-V host write failed: ${code ?? (err as Error)?.name ?? 'unknown'}`);
    await auditFail('store-failed');
    return new ServiceUnavailableException('Host could not be stored');
  }
}
