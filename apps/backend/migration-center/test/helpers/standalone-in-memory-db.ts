/**
 * In-memory stand-in for standalone_servers / standalone_discovery_runs (M2-05 tests; no Postgres
 * without Docker). Implements the TypeORM Repository / EntityManager subset that
 * StandaloneInventoryService and the sync use, with the constraints that matter here:
 * - unique (migrationProjectId, lower(address)) on servers → driverError.code 23505;
 * - address NOT NULL (23502) — the legacy upsert must set it;
 * - FK servers.credentialId → known credential ids (23503) when `credentialIds` is set;
 * - ON DELETE CASCADE server → runs;
 * - column defaults as in migration 1794787200000;
 * - transaction(): snapshot + rollback on throw; `failOn(table, op)` injects a driver error.
 */
import { randomUUID } from 'crypto';
import { StandaloneServerEntity } from '../../src/standalone-inventory/entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from '../../src/standalone-inventory/entities/standalone-discovery-run.entity';

type Row = Record<string, unknown> & { id: string };
export type StandaloneTable = 'servers' | 'runs';
type Op = 'insert' | 'update' | 'delete';

const TABLE_OF = new Map<unknown, StandaloneTable>([
  [StandaloneServerEntity, 'servers'], [StandaloneDiscoveryRunEntity, 'runs'],
]);

function defaults(table: StandaloneTable, now: Date): Record<string, unknown> {
  if (table === 'servers') {
    return {
      osFamily: null, credentialId: null, port: null, winrmScheme: 'https', verifyCert: true, useSudo: false, sshHostKeySha256: null,
      connectionStatus: 'unknown', lastAttemptAt: null, lastSuccessAt: null, lastErrorType: null, lastErrorMessage: null, lastRunId: null,
      inventory: null, bootMode: null, secureBootEnabled: null, tpmPresent: null, tpmVersion: null, manufacturer: null, model: null,
      serialNumber: null, isVirtual: null, virtualPlatform: null, architecture: null, kernelVersion: null, hasLvm: null,
      hasSoftwareRaid: null, hasDynamicDisks: null, bootDiskPartitionStyle: null,
      findings: [], findingsRulesVersion: null, findingsEvaluatedAt: null, blockerCount: 0,
      hostname: null, fqdn: null, ipAddresses: [], macAddresses: [], osType: 'windows', osName: null, osVersion: null, osBuild: null,
      cpuModel: null, cpuCores: null, cpuLogicalProcessors: null, totalRamGb: null, totalDiskGb: null,
      disks: [], networkInterfaces: [], windowsRoles: [], windowsFeatures: [], installedSoftware: [], runningServices: [],
      scheduledTasks: [], certificates: [], localUsers: [], localGroups: [], networkShares: [], printers: [], iisConfig: null,
      sqlInstances: [], domain: null, domainJoined: null, discoveredAt: null, metadata: {}, createdAt: now, updatedAt: now,
    };
  }
  return {
    status: 'queued', actorId: null, queuedAt: now, startedAt: null, finishedAt: null, errorType: null, errorMessage: null,
    scriptVersion: null, schemaVersion: null, rawOutputSha256: null, diskCount: null, findingsCount: null, blockerCount: null, warnings: [],
  };
}

function isIn(v: unknown): v is { _type: 'in'; _value: unknown[] } {
  return !!v && typeof v === 'object' && (v as { _type?: string })._type === 'in';
}

function isNull(v: unknown): boolean {
  return !!v && typeof v === 'object' && (v as { _type?: string })._type === 'isNull';
}

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => (isIn(v) ? v._value.includes(row[k]) : isNull(v) ? row[k] === null : row[k] === v));
}

const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

export function dbError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code, driverError: { code } });
}

export class InMemoryStandaloneDb {
  tables: Record<StandaloneTable, Map<string, Row>> = { servers: new Map(), runs: new Map() };
  /** When set, servers.credentialId must be one of these (FK). */
  credentialIds: Set<string> | null = null;
  private failures: { table: StandaloneTable; op: Op; error: Error }[] = [];
  private clock = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly manager: any;

  constructor() {
    this.manager = this.makeManager();
  }

  /** The next `op` on `table` throws `error` (default: a generic driver error). */
  failOn(table: StandaloneTable, op: Op, error: Error = dbError('XX000', 'injected failure')): void {
    this.failures.push({ table, op, error });
  }

  rows(table: StandaloneTable): Row[] {
    return [...this.tables[table].values()].map(clone);
  }

  row(table: StandaloneTable, id: string): Row | undefined {
    return clone(this.tables[table].get(id));
  }

  repo(entity: unknown) {
    const table = TABLE_OF.get(entity)!;
    return {
      manager: this.manager,
      create: (v: Record<string, unknown>) => ({ ...v }),
      find: async (o: { where?: Record<string, unknown>; order?: Record<string, 'ASC' | 'DESC'>; take?: number } = {}) => this.find(table, o),
      findOne: async (o: { where: Record<string, unknown> }) => this.find(table, o)[0] ?? null,
      count: async (o: { where?: Record<string, unknown> } = {}) => this.find(table, o).length,
      save: async (v: Record<string, unknown>) => this.save(table, v),
      insert: async (v: Record<string, unknown> | Record<string, unknown>[]) => this.insert(table, v),
      update: async (where: Record<string, unknown>, patch: Record<string, unknown>) => this.update(table, where, patch),
      delete: async (where: Record<string, unknown>) => this.delete(table, where),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private makeManager(): any {
    const t = (e: unknown): StandaloneTable => {
      const table = TABLE_OF.get(e);
      if (!table) throw new Error('unknown entity');
      return table;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const manager: any = {
      find: async (e: unknown, o: { where?: Record<string, unknown> } = {}) => this.find(t(e), o),
      findOne: async (e: unknown, o: { where: Record<string, unknown> }) => this.find(t(e), o)[0] ?? null,
      insert: async (e: unknown, v: Record<string, unknown> | Record<string, unknown>[]) => this.insert(t(e), v),
      update: async (e: unknown, where: Record<string, unknown>, patch: Record<string, unknown>) => this.update(t(e), where, patch),
      delete: async (e: unknown, where: Record<string, unknown>) => this.delete(t(e), where),
      save: async (e: unknown, v: Record<string, unknown>) => this.save(t(e), v),
      transaction: async <T>(cb: (m: unknown) => Promise<T>): Promise<T> => {
        const snapshot = Object.fromEntries(Object.entries(this.tables).map(([k, m]) => [k, new Map([...m].map(([id, r]) => [id, clone(r)]))])) as InMemoryStandaloneDb['tables'];
        try {
          return await cb(manager);
        } catch (err) {
          this.tables = snapshot;
          throw err;
        }
      },
    };
    return manager;
  }

  private now(): Date {
    return new Date(Date.UTC(2026, 10, 30, 10, 0, 0) + this.clock++ * 1000);
  }

  private maybeFail(table: StandaloneTable, op: Op): void {
    const i = this.failures.findIndex((f) => f.table === table && f.op === op);
    if (i >= 0) throw this.failures.splice(i, 1)[0].error;
  }

  private find(table: StandaloneTable, o: { where?: Record<string, unknown>; order?: Record<string, 'ASC' | 'DESC'>; take?: number }): Row[] {
    let rows = [...this.tables[table].values()].filter((r) => matches(r, o.where));
    if (o.order) {
      const [[k, dir]] = Object.entries(o.order);
      rows.sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : String(a[k]) > String(b[k]) ? 1 : 0) * (dir === 'DESC' ? -1 : 1));
    }
    if (o.take) rows = rows.slice(0, o.take);
    return rows.map(clone);
  }

  private checkConstraints(table: StandaloneTable, row: Row): void {
    if (table !== 'servers') {
      // FK on insert only: a concurrently deleted server cascades its runs in Postgres.
      if (!this.tables.runs.has(row.id) && !this.tables.servers.has(String(row.serverId))) throw dbError('23503', 'insert or update on table "standalone_discovery_runs" violates foreign key constraint');
      return;
    }
    if (row.address === null || row.address === undefined) {
      throw dbError('23502', 'null value in column "address" of relation "standalone_servers" violates not-null constraint');
    }
    if (row.osFamily !== null && !['windows', 'linux'].includes(String(row.osFamily))) {
      throw dbError('23514', 'new row for relation "standalone_servers" violates check constraint "CHK_standalone_servers_osFamily"');
    }
    const others = [...this.tables.servers.values()].filter((r) => r.id !== row.id);
    if (others.some((r) => r.migrationProjectId === row.migrationProjectId && String(r.address).toLowerCase() === String(row.address).toLowerCase())) {
      throw dbError('23505', 'duplicate key value violates unique constraint "UQ_standalone_servers_project_address"');
    }
    if (this.credentialIds && row.credentialId && !this.credentialIds.has(String(row.credentialId))) {
      throw dbError('23503', 'insert or update on table "standalone_servers" violates foreign key constraint');
    }
  }

  private insertOne(table: StandaloneTable, v: Record<string, unknown>): Row {
    const now = this.now();
    const row = { ...defaults(table, now), ...clone(v), id: (v.id as string) ?? randomUUID() } as Row;
    for (const [k, val] of Object.entries(row)) if (val === undefined) row[k] = (defaults(table, now) as Record<string, unknown>)[k] ?? null;
    this.checkConstraints(table, row);
    this.tables[table].set(row.id, row);
    return row;
  }

  private insert(table: StandaloneTable, v: Record<string, unknown> | Record<string, unknown>[]) {
    this.maybeFail(table, 'insert');
    const rows = (Array.isArray(v) ? v : [v]).map((x) => this.insertOne(table, x));
    return { identifiers: rows.map((r) => ({ id: r.id })) };
  }

  private save(table: StandaloneTable, v: Record<string, unknown>): Row {
    if (v.id && this.tables[table].has(v.id as string)) {
      this.update(table, { id: v.id }, v);
      return clone(this.tables[table].get(v.id as string)!);
    }
    this.maybeFail(table, 'insert');
    return clone(this.insertOne(table, v));
  }

  private update(table: StandaloneTable, where: Record<string, unknown>, patch: Record<string, unknown>) {
    this.maybeFail(table, 'update');
    const rows = [...this.tables[table].values()].filter((r) => matches(r, where));
    for (const r of rows) {
      const next = { ...r, ...clone(patch), id: r.id, updatedAt: this.now() } as Row;
      for (const [k, val] of Object.entries(patch)) if (val === undefined) next[k] = r[k];
      this.checkConstraints(table, next);
      this.tables[table].set(r.id, next);
    }
    return { affected: rows.length };
  }

  private delete(table: StandaloneTable, where: Record<string, unknown>) {
    this.maybeFail(table, 'delete');
    const rows = [...this.tables[table].values()].filter((r) => matches(r, where));
    for (const r of rows) {
      this.tables[table].delete(r.id);
      if (table === 'servers') this.delete('runs', { serverId: r.id });
    }
    return { affected: rows.length };
  }
}
