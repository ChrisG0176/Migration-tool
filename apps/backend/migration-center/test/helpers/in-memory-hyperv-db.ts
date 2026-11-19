/**
 * In-memory stand-in for the Hyper-V inventory tables (M1-06 tests; no Postgres without Docker).
 *
 * Implements the TypeORM Repository / EntityManager subset HyperVInventoryService and the sync
 * use, with the constraints that matter for the behaviour under test:
 * - unique (migrationProjectId, lower(address)) on hosts, (hostId, vmId) on VMs,
 *   (hostId, name) on switches → error with driverError.code 23505;
 * - FK hosts.credentialId → known credential ids (23503) when `credentialIds` is set;
 * - ON DELETE CASCADE host → vms/switches/runs, vm → disks/nics;
 * - column defaults as in the DB; hyperv_vms.state / replicationState are NOT NULL without a
 *   default (23502 when the service does not write them);
 * - transaction(): snapshot + rollback on throw; `failOn(table, op)` injects a driver error.
 */
import { randomUUID } from 'crypto';
import { HyperVHostEntity } from '../../src/hyperv-inventory/entities/hyperv-host.entity';
import { HyperVVMEntity } from '../../src/hyperv-inventory/entities/hyperv-vm.entity';
import { HyperVClusterEntity } from '../../src/hyperv-inventory/entities/hyperv-cluster.entity';
import { HyperVSwitchEntity } from '../../src/hyperv-inventory/entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from '../../src/hyperv-inventory/entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from '../../src/hyperv-inventory/entities/hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from '../../src/hyperv-inventory/entities/hyperv-discovery-run.entity';

type Row = Record<string, unknown> & { id: string };
type Table = 'hosts' | 'vms' | 'clusters' | 'switches' | 'disks' | 'nics' | 'runs';
type Op = 'insert' | 'update' | 'delete';

const TABLE_OF = new Map<unknown, Table>([
  [HyperVHostEntity, 'hosts'], [HyperVVMEntity, 'vms'], [HyperVClusterEntity, 'clusters'],
  [HyperVSwitchEntity, 'switches'], [HyperVVmDiskEntity, 'disks'], [HyperVVmNicEntity, 'nics'],
  [HyperVDiscoveryRunEntity, 'runs'],
]);

function defaults(table: Table, now: Date): Record<string, unknown> {
  switch (table) {
    case 'hosts': return {
      role: 'source', winrmScheme: 'https', winrmPort: 5986, verifyCert: true, connectionStatus: 'unknown',
      lastAttemptAt: null, lastSuccessAt: null, lastErrorType: null, lastErrorMessage: null, lastRunId: null,
      capabilities: {}, hostname: null, ipAddress: null, fqdn: null, osVersion: null, osBuild: null, cpuSockets: null,
      cpuCoresPerSocket: null, cpuLogicalProcessors: null, cpuModel: null, totalRamGb: null, freeRamGb: null,
      hypervVersion: null, scvmmManaged: false, numaNodes: null, storagePools: [], totalVMs: 0, runningVMs: 0,
      discoveredAt: null, metadata: {}, credentialId: null, createdAt: now, updatedAt: now,
    };
    case 'vms': return {
      // state / replicationState / memoryAssignedGb have no DB default (migration 1794700800000).
      generation: 'gen2', presence: 'present', lastSeenAt: null, lastRunId: null, firmware: {},
      cpuCount: 1, memoryAssignedGb: null, checkpointCount: null, ipAddresses: [],
      discoveredAt: now, createdAt: now, updatedAt: now,
    };
    case 'runs': return {
      status: 'queued', actorId: null, queuedAt: now, startedAt: null, finishedAt: null, errorType: null, errorMessage: null,
      scriptVersion: null, schemaVersion: null, rawOutputSha256: null, vmCount: null, warnings: [],
    };
    case 'nics': return { ipAddresses: [], createdAt: now };
    default: return { createdAt: now, updatedAt: now };
  }
}

function isIn(v: unknown): v is { _type: 'in'; _value: unknown[] } {
  return !!v && typeof v === 'object' && (v as { _type?: string })._type === 'in';
}

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  return Object.entries(where ?? {}).every(([k, v]) => (isIn(v) ? v._value.includes(row[k]) : row[k] === v));
}

const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

function dbError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code, driverError: { code } });
}

export class InMemoryHyperVDb {
  tables: Record<Table, Map<string, Row>> = {
    hosts: new Map(), vms: new Map(), clusters: new Map(), switches: new Map(), disks: new Map(), nics: new Map(), runs: new Map(),
  };
  /** When set, hosts.credentialId must be one of these (FK). */
  credentialIds: Set<string> | null = null;
  private failures: { table: Table; op: Op; error: Error }[] = [];
  private clock = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly manager: any;

  constructor() {
    this.manager = this.makeManager();
  }

  /** The next `op` on `table` throws `error` (default: a generic driver error). */
  failOn(table: Table, op: Op, error: Error = dbError('XX000', 'injected failure')): void {
    this.failures.push({ table, op, error });
  }

  rows(table: Table): Row[] {
    return [...this.tables[table].values()].map(clone);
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
    const t = (e: unknown): Table => {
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
        const snapshot = Object.fromEntries(Object.entries(this.tables).map(([k, m]) => [k, new Map([...m].map(([id, r]) => [id, clone(r)]))])) as InMemoryHyperVDb['tables'];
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
    return new Date(Date.UTC(2026, 10, 19, 10, 0, 0) + this.clock++ * 1000);
  }

  private maybeFail(table: Table, op: Op): void {
    const i = this.failures.findIndex((f) => f.table === table && f.op === op);
    if (i >= 0) throw this.failures.splice(i, 1)[0].error;
  }

  private find(table: Table, o: { where?: Record<string, unknown>; order?: Record<string, 'ASC' | 'DESC'>; take?: number }): Row[] {
    let rows = [...this.tables[table].values()].filter((r) => matches(r, o.where));
    if (o.order) {
      const [[k, dir]] = Object.entries(o.order);
      rows.sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : String(a[k]) > String(b[k]) ? 1 : 0) * (dir === 'DESC' ? -1 : 1));
    }
    if (o.take) rows = rows.slice(0, o.take);
    return rows.map(clone);
  }

  private checkConstraints(table: Table, row: Row): void {
    const others = [...this.tables[table].values()].filter((r) => r.id !== row.id);
    const dup = (pred: (r: Row) => boolean) => {
      if (others.some(pred)) throw dbError('23505', `duplicate key value violates unique constraint (${table})`);
    };
    if (table === 'hosts') {
      dup((r) => r.migrationProjectId === row.migrationProjectId && String(r.address).toLowerCase() === String(row.address).toLowerCase());
      if (this.credentialIds && row.credentialId && !this.credentialIds.has(String(row.credentialId))) {
        throw dbError('23503', 'insert or update on table "hyperv_hosts" violates foreign key constraint');
      }
    }
    if (table === 'vms') dup((r) => r.hostId === row.hostId && r.vmId === row.vmId);
    if (table === 'vms') for (const col of ['state', 'replicationState']) {
      if (row[col] === null || row[col] === undefined) throw dbError('23502', `null value in column "${col}" of relation "hyperv_vms" violates not-null constraint`);
    }
    if (table === 'switches') dup((r) => r.hostId === row.hostId && r.name === row.name);
  }

  private insertOne(table: Table, v: Record<string, unknown>): Row {
    const now = this.now();
    const row = { ...defaults(table, now), ...clone(v), id: (v.id as string) ?? randomUUID() } as Row;
    for (const [k, val] of Object.entries(row)) if (val === undefined) row[k] = (defaults(table, now) as Record<string, unknown>)[k] ?? null;
    this.checkConstraints(table, row);
    this.tables[table].set(row.id, row);
    return row;
  }

  private insert(table: Table, v: Record<string, unknown> | Record<string, unknown>[]) {
    this.maybeFail(table, 'insert');
    const list = Array.isArray(v) ? v : [v];
    const rows = list.map((x) => this.insertOne(table, x));
    return { identifiers: rows.map((r) => ({ id: r.id })) };
  }

  private save(table: Table, v: Record<string, unknown>): Row {
    if (v.id && this.tables[table].has(v.id as string)) {
      this.update(table, { id: v.id }, v);
      return clone(this.tables[table].get(v.id as string)!);
    }
    this.maybeFail(table, 'insert');
    return clone(this.insertOne(table, v));
  }

  private update(table: Table, where: Record<string, unknown>, patch: Record<string, unknown>) {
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

  private delete(table: Table, where: Record<string, unknown>) {
    this.maybeFail(table, 'delete');
    const rows = [...this.tables[table].values()].filter((r) => matches(r, where));
    for (const r of rows) {
      this.tables[table].delete(r.id);
      if (table === 'hosts') for (const t of ['vms', 'switches', 'runs'] as const) this.delete(t, { hostId: r.id });
      if (table === 'vms') for (const t of ['disks', 'nics'] as const) this.delete(t, { vmId: r.id });
    }
    return { affected: rows.length };
  }
}
