/**
 * DB-free parity check for the M1 Hyper-V inventory schema (IMPLEMENTATION_PLAN §4a, ADR-012).
 *
 * Replays every migration-center migration up to and including
 * 1794700800000-RemoveInventedHyperVVmDefaults (the §4a follow-ups 1794614400000 and 1794700800000
 * to 1794528000000-AddHyperVRegistrationAndStableInventory) into an in-memory schema model
 * (tables → columns/constraints, indexes) via a recording QueryRunner, then checks:
 * - entity metadata vs the final schema (columns, nullability, defaults, types of new
 *   columns, FKs incl. ON DELETE, uniques, checks, indexes);
 * - each down() restores exactly the schema before its up();
 * - backfill/dedupe SQL runs before the unique indexes, and down() fills NULLs before
 *   restoring NOT NULL.
 * The real up/down drill against Postgres is scripts/verify-rollback.mjs (CI).
 */
import 'reflect-metadata';
import { DataSource, EntityMetadata, MigrationInterface, QueryRunner } from 'typeorm';
import { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';
import { HyperVHostEntity } from '../hyperv-host.entity';
import { HyperVVMEntity } from '../hyperv-vm.entity';
import { HyperVSwitchEntity } from '../hyperv-switch.entity';
import { HyperVVmDiskEntity } from '../hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from '../hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from '../hyperv-discovery-run.entity';
import { ManagedCredentialEntity } from '../../../credentials/entities/managed-credential.entity';
import { InitialSchema1719446400000 } from '../../../migrations/1719446400000-InitialSchema';
import { AddManagedCredentialsAndAuditEvents1794441600000 } from '../../../migrations/1794441600000-AddManagedCredentialsAndAuditEvents';
import { AddHyperVRegistrationAndStableInventory1794528000000 } from '../../../migrations/1794528000000-AddHyperVRegistrationAndStableInventory';
import { MakeHyperVDiscoveryFieldsNullable1794614400000 } from '../../../migrations/1794614400000-MakeHyperVDiscoveryFieldsNullable';
import { RemoveInventedHyperVVmDefaults1794700800000 } from '../../../migrations/1794700800000-RemoveInventedHyperVVmDefaults';
import { AddInventoryTenant1795046400000 } from '../../../migrations/1795046400000-AddInventoryTenant';
import { AddHyperVDiscoveryRunTenant1797264000000 } from '../../../migrations/1797264000000-AddHyperVDiscoveryRunTenant';
import { AddHyperVChildTenantOwnership1797436800000 } from '../../../migrations/1797436800000-AddHyperVChildTenantOwnership';

// ── Recording runner + schema model ─────────────────────────────────────────

interface Col { type: string; notNull: boolean; default?: string }
interface Table { cols: Map<string, Col>; constraints: Map<string, string> }
interface Schema { tables: Map<string, Table>; indexes: Map<string, string> }

async function record(fn: (r: QueryRunner) => Promise<void>): Promise<string[]> {
  const sql: string[] = [];
  const runner = { query: async (q: string) => { sql.push(q.replace(/\s+/g, ' ').trim()); } } as unknown as QueryRunner;
  await fn(runner);
  return sql;
}

function parseColDef(rest: string): Col {
  const def = rest.match(/\sDEFAULT\s+(.+)$/i)?.[1]?.trim();
  const type = rest.replace(/\s+(NOT NULL|DEFAULT)\b.*$/i, '').trim().toUpperCase();
  return { type, notNull: /\bNOT NULL\b/i.test(rest), ...(def !== undefined ? { default: def } : {}) };
}

function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0; let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function table(s: Schema, name: string): Table {
  const t = s.tables.get(name);
  if (!t) throw new Error(`unknown table ${name}`);
  return t;
}

/** Applies one DDL statement to the model; data statements are ignored, anything else throws. */
function apply(s: Schema, q: string): void {
  let m: RegExpMatchArray | null;
  if ((m = q.match(/^CREATE TABLE "(\w+)" \((.*)\)$/))) {
    const t: Table = { cols: new Map(), constraints: new Map() };
    for (const part of splitTopLevel(m[2])) {
      const c = part.match(/^CONSTRAINT "(\w+)" (.*)$/);
      if (c) { t.constraints.set(c[1], c[2]); continue; }
      const col = part.match(/^"(\w+)" (.*)$/);
      if (!col) throw new Error(`unparsed column: ${part}`);
      t.cols.set(col[1], parseColDef(col[2]));
    }
    s.tables.set(m[1], t);
  } else if ((m = q.match(/^DROP TABLE (?:IF EXISTS )?"(\w+)"$/))) {
    s.tables.delete(m[1]);
    for (const [n, def] of s.indexes) if (def.includes(` ON "${m[1]}" `)) s.indexes.delete(n);
  } else if ((m = q.match(/^CREATE (?:UNIQUE )?INDEX "(\w+)" (ON .*)$/))) {
    s.indexes.set(m[1], q);
  } else if ((m = q.match(/^DROP INDEX (?:IF EXISTS )?"(\w+)"$/))) {
    s.indexes.delete(m[1]);
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" ADD(?: COLUMN)? "(\w+)" (.*)$/))) {
    table(s, m[1]).cols.set(m[2], parseColDef(m[3]));
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" DROP COLUMN (?:IF EXISTS )?"(\w+)"$/))) {
    table(s, m[1]).cols.delete(m[2]);
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" ALTER COLUMN "(\w+)" (SET|DROP) NOT NULL$/))) {
    table(s, m[1]).cols.get(m[2])!.notNull = m[3] === 'SET';
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" ALTER COLUMN "(\w+)" SET DEFAULT (.+)$/))) {
    table(s, m[1]).cols.get(m[2])!.default = m[3];
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" ALTER COLUMN "(\w+)" DROP DEFAULT$/))) {
    delete table(s, m[1]).cols.get(m[2])!.default;
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)" (.*)$/))) {
    table(s, m[1]).constraints.set(m[2], m[3]);
  } else if ((m = q.match(/^ALTER TABLE "(\w+)" DROP CONSTRAINT (?:IF EXISTS )?"(\w+)"$/))) {
    table(s, m[1]).constraints.delete(m[2]);
  } else if (/^(UPDATE |DO \$\$|CREATE EXTENSION )/.test(q)) {
    // data / extension statements do not change the modelled schema
  } else {
    throw new Error(`unmodelled statement: ${q}`);
  }
}

function snapshot(s: Schema): unknown {
  const tables: Record<string, unknown> = {};
  for (const [n, t] of [...s.tables].sort(([a], [b]) => a.localeCompare(b))) {
    tables[n] = {
      cols: Object.fromEntries([...t.cols].sort(([a], [b]) => a.localeCompare(b))),
      constraints: Object.fromEntries([...t.constraints].sort(([a], [b]) => a.localeCompare(b))),
    };
  }
  return { tables, indexes: Object.fromEntries([...s.indexes].sort(([a], [b]) => a.localeCompare(b))) };
}

const clone = (s: Schema): Schema => ({
  tables: new Map([...s.tables].map(([n, t]) => [n, {
    cols: new Map([...t.cols].map(([c, v]) => [c, { ...v }])),
    constraints: new Map(t.constraints),
  }])),
  indexes: new Map(s.indexes),
});

// ── Entity → SQL expectations ───────────────────────────────────────────────

function expectedDefault(c: ColumnMetadata): string | undefined {
  const d = c.default as unknown;
  if (d === undefined) return undefined;
  if (typeof d === 'function') return String((d as () => string)()).toUpperCase();
  if (typeof d === 'string') return `'${d}'`;
  if (typeof d === 'boolean') return d ? 'TRUE' : 'FALSE';
  return String(d);
}

function expectedType(c: ColumnMetadata): string {
  const t = c.type as unknown;
  if (t === String) return c.length ? `VARCHAR(${c.length})` : 'VARCHAR';
  if (t === Number) return 'INTEGER';
  if (t === Boolean) return 'BOOLEAN';
  switch (t) {
    case 'varchar': return c.length ? `VARCHAR(${c.length})` : 'VARCHAR';
    case 'char': return `CHAR(${c.length})`;
    case 'int': return 'INTEGER';
    case 'decimal': return `DECIMAL(${c.precision},${c.scale})`;
    default: return String(t).toUpperCase();
  }
}

const fkSql = (fk: EntityMetadata['foreignKeys'][number]) =>
  `FOREIGN KEY (${fk.columnNames.map((n) => `"${n}"`).join(', ')}) REFERENCES "${fk.referencedTablePath}"(${fk.referencedColumnNames.map((n) => `"${n}"`).join(', ')}) ON DELETE ${fk.onDelete}`;

// ── Suite ───────────────────────────────────────────────────────────────────

const ENTITIES = [
  HyperVHostEntity, HyperVVMEntity, HyperVSwitchEntity,
  HyperVVmDiskEntity, HyperVVmNicEntity, HyperVDiscoveryRunEntity,
];
const NEW_TABLES = ['hyperv_switches', 'hyperv_vm_disks', 'hyperv_vm_nics', 'hyperv_discovery_runs'];
/** Indexes declared with `synchronize: false` because TypeORM cannot express them. */
const CUSTOM_INDEXES: Record<string, string> = {
  UQ_hyperv_hosts_project_address:
    'CREATE UNIQUE INDEX "UQ_hyperv_hosts_project_address" ON "hyperv_hosts" ("migrationProjectId", lower("address"))',
  IDX_hyperv_discovery_runs_host_queuedAt:
    'CREATE INDEX "IDX_hyperv_discovery_runs_host_queuedAt" ON "hyperv_discovery_runs" ("hostId", "queuedAt" DESC)',
};

describe('Hyper-V inventory schema (M1-03/04/05)', () => {
  let ds: DataSource;
  let before: Schema;
  let after: Schema;
  let reverted: Schema;
  let upSql: string[];
  let downSql: string[];
  /** After the 1794614400000 follow-up. */
  let amended: Schema;
  /** After the 1794700800000 follow-up; this is what the entities must match. */
  let final: Schema;
  let defaultsReverted: Schema;
  let defaultsUpSql: string[];
  let defaultsDownSql: string[];
  let followUpReverted: Schema;
  let followUpUpSql: string[];
  let followUpDownSql: string[];
  let tenantDownSql: string[];

  beforeAll(async () => {
    ds = new DataSource({ type: 'postgres', entities: [...ENTITIES, ManagedCredentialEntity] });
    await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();

    const schema: Schema = { tables: new Map(), indexes: new Map() };
    const prior: MigrationInterface[] = [new InitialSchema1719446400000(), new AddManagedCredentialsAndAuditEvents1794441600000()];
    for (const m of prior) for (const q of await record((r) => m.up(r))) apply(schema, q);
    before = clone(schema);

    const migration = new AddHyperVRegistrationAndStableInventory1794528000000();
    upSql = await record((r) => migration.up(r));
    for (const q of upSql) apply(schema, q);
    after = clone(schema);

    const followUp = new MakeHyperVDiscoveryFieldsNullable1794614400000();
    followUpUpSql = await record((r) => followUp.up(r));
    for (const q of followUpUpSql) apply(schema, q);
    amended = clone(schema);

    const defaults = new RemoveInventedHyperVVmDefaults1794700800000();
    defaultsUpSql = await record((r) => defaults.up(r));
    for (const q of defaultsUpSql) apply(schema, q);
    final = clone(schema);
    defaultsDownSql = await record((r) => defaults.down(r));
    for (const q of defaultsDownSql) apply(schema, q);
    defaultsReverted = clone(schema);

    const tenant = new AddInventoryTenant1795046400000();
    const defaultsUpAgain = await record((r) => defaults.up(r));
    for (const q of defaultsUpAgain) apply(schema, q);
    const tenantUpSql = await record((r) => tenant.up(r));
    for (const q of tenantUpSql) apply(schema, q);
    const discoveryRunTenant = new AddHyperVDiscoveryRunTenant1797264000000();
    const discoveryRunTenantUpSql = await record((r) => discoveryRunTenant.up(r));
    for (const q of discoveryRunTenantUpSql) apply(schema, q);
    const childTenant = new AddHyperVChildTenantOwnership1797436800000();
    const childTenantUpSql = await record((r) => childTenant.up(r));
    for (const q of childTenantUpSql) apply(schema, q);
    final = clone(schema);
    const childTenantDownSql = await record((r) => childTenant.down(r));
    for (const q of childTenantDownSql) apply(schema, q);
    const discoveryRunTenantDownSql = await record((r) => discoveryRunTenant.down(r));
    for (const q of discoveryRunTenantDownSql) apply(schema, q);
    tenantDownSql = await record((r) => tenant.down(r));
    for (const q of tenantDownSql) apply(schema, q);
    for (const q of defaultsDownSql) apply(schema, q);

    followUpDownSql = await record((r) => followUp.down(r));
    for (const q of followUpDownSql) apply(schema, q);
    followUpReverted = clone(schema);

    downSql = await record((r) => migration.down(r));
    for (const q of downSql) apply(schema, q);
    reverted = schema;
  });

  const metaOf = (e: Function) => ds.getMetadata(e);

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: columns, nullability and defaults match the migrated schema', (_n, entity) => {
    const meta = metaOf(entity);
    const t = table(final, meta.tableName);
    expect([...t.cols.keys()].sort()).toEqual(meta.columns.map((c) => c.databaseName).sort());
    for (const c of meta.columns) {
      const col = t.cols.get(c.databaseName)!;
      expect({ col: c.databaseName, notNull: col.notNull }).toEqual({ col: c.databaseName, notNull: !c.isNullable });
      if (c.isGenerated || c.isCreateDate || c.isUpdateDate) continue;
      expect({ col: c.databaseName, default: col.default?.toUpperCase() })
        .toEqual({ col: c.databaseName, default: expectedDefault(c)?.toUpperCase() });
    }
  });

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: SQL types of every column added in M1 match the entity', (_n, entity) => {
    const meta = metaOf(entity);
    const prev = before.tables.get(meta.tableName);
    const t = table(final, meta.tableName);
    const added = meta.columns.filter((c) => !prev?.cols.has(c.databaseName));
    expect(added.length).toBeGreaterThan(0);
    for (const c of added) {
      if (c.isCreateDate || c.isUpdateDate) {
        expect(t.cols.get(c.databaseName)!.type).toBe('TIMESTAMPTZ');
        continue;
      }
      const actualType = t.cols.get(c.databaseName)!.type.replace(/^CHARACTER VARYING/i, 'VARCHAR');
      expect({ col: c.databaseName, type: actualType })
        .toEqual({ col: c.databaseName, type: expectedType(c) });
    }
  });

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: FKs, uniques, checks and indexes are named and defined identically', (_n, entity) => {
    const meta = metaOf(entity);
    const t = table(final, meta.tableName);
    const declared = new Set<string>();
    for (const fk of meta.foreignKeys) {
      declared.add(fk.name);
      expect(t.constraints.get(fk.name)).toBe(fkSql(fk));
    }
    for (const u of meta.uniques) {
      declared.add(u.name);
      expect(t.constraints.get(u.name)).toBe(`UNIQUE (${u.columns.map((c) => `"${c.databaseName}"`).join(', ')})`);
    }
    for (const ch of meta.checks) {
      declared.add(ch.name);
      expect(t.constraints.get(ch.name)).toBe(`CHECK (${ch.expression})`);
    }
    // No constraint in the DB that the entity does not declare (PKs aside).
    expect([...t.constraints.keys()].filter((n) => !n.startsWith('PK_')).sort()).toEqual([...declared].sort());

    const dbIndexes = [...final.indexes].filter(([, q]) => q.includes(` ON "${meta.tableName}" `)).map(([n]) => n).sort();
    expect(meta.indices.map((i) => i.name).sort()).toEqual(dbIndexes);
    for (const idx of meta.indices) {
      if (CUSTOM_INDEXES[idx.name]) {
        expect(idx.synchronize).toBe(false);
        expect(final.indexes.get(idx.name)).toBe(CUSTOM_INDEXES[idx.name]);
      } else {
        const cols = idx.columns.map((c) => `"${c.databaseName}"`).join(', ');
        expect(final.indexes.get(idx.name)).toBe(`CREATE INDEX "${idx.name}" ON "${meta.tableName}" (${cols})`);
      }
    }
  });

  it('§4a: FK actions — credential RESTRICT, children CASCADE', () => {
    expect(table(after, 'hyperv_hosts').constraints.get('FK_hyperv_hosts_credential'))
      .toBe('FOREIGN KEY ("credentialId") REFERENCES "managed_credentials"("id") ON DELETE RESTRICT');
    expect(table(after, 'hyperv_switches').constraints.get('FK_hyperv_switches_host')).toMatch(/REFERENCES "hyperv_hosts"\("id"\) ON DELETE CASCADE$/);
    expect(table(after, 'hyperv_discovery_runs').constraints.get('FK_hyperv_discovery_runs_host')).toMatch(/REFERENCES "hyperv_hosts"\("id"\) ON DELETE CASCADE$/);
    expect(table(after, 'hyperv_vm_disks').constraints.get('FK_hyperv_vm_disks_vm')).toMatch(/REFERENCES "hyperv_vms"\("id"\) ON DELETE CASCADE$/);
    expect(table(after, 'hyperv_vm_nics').constraints.get('FK_hyperv_vm_nics_vm')).toMatch(/REFERENCES "hyperv_vms"\("id"\) ON DELETE CASCADE$/);
  });

  it('§4a: removed jsonb columns are gone; discovered host columns are NULLable without invented defaults', () => {
    expect(table(after, 'hyperv_hosts').cols.has('virtualSwitches')).toBe(false);
    expect(table(after, 'hyperv_vms').cols.has('virtualDisks')).toBe(false);
    expect(table(after, 'hyperv_vms').cols.has('networkAdapters')).toBe(false);
    const hosts = table(after, 'hyperv_hosts');
    for (const c of ['hostname', 'ipAddress', 'osVersion', 'osBuild', 'cpuModel', 'hypervVersion',
      'cpuSockets', 'cpuCoresPerSocket', 'cpuLogicalProcessors', 'totalRamGb', 'freeRamGb', 'numaNodes']) {
      expect({ c, ...hosts.cols.get(c) }).toEqual({ c, type: expect.any(String), notNull: false });
    }
    expect(hosts.cols.get('address')).toEqual({ type: 'VARCHAR(255)', notNull: true });
  });

  it('up(): address backfill and dedupe run before the unique indexes', () => {
    const at = (re: RegExp) => {
      const i = upSql.findIndex((q) => re.test(q));
      expect({ re: String(re), found: i >= 0 }).toEqual({ re: String(re), found: true });
      return i;
    };
    const order = [
      at(/^ALTER TABLE "hyperv_hosts" ADD COLUMN "address" VARCHAR\(255\)$/),
      at(/^UPDATE "hyperv_hosts" SET "address" = COALESCE\( NULLIF\(btrim\("fqdn"\), ''\), NULLIF\(btrim\("hostname"\), ''\)/),
      at(/^ALTER TABLE "hyperv_hosts" ALTER COLUMN "address" SET NOT NULL$/),
      at(/^DO \$\$.*DELETE FROM "hyperv_hosts".*PARTITION BY "migrationProjectId", lower\("address"\) ORDER BY "updatedAt" DESC.*rn > 1.*RAISE NOTICE/),
      at(/^DO \$\$.*DELETE FROM "hyperv_vms".*PARTITION BY "hostId", "vmId" ORDER BY "updatedAt" DESC.*rn > 1.*RAISE NOTICE/),
      at(/^CREATE UNIQUE INDEX "UQ_hyperv_hosts_project_address"/),
      at(/^ALTER TABLE "hyperv_vms" ADD CONSTRAINT "UQ_hyperv_vms_host_vmid" UNIQUE/),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Nothing else creates a unique index/constraint before the dedupe.
    const firstUnique = upSql.findIndex((q) => /UNIQUE/.test(q) && !/^DO \$\$/.test(q));
    expect(firstUnique).toBe(order[5]);
  });

  it('down() restores exactly the pre-up schema', () => {
    expect(snapshot(reverted)).toEqual(snapshot(before));
  });

  it('down() fills NULLs in discovered host columns before restoring NOT NULL', () => {
    const cols = ['hostname', 'ipAddress', 'osVersion', 'osBuild', 'cpuModel', 'hypervVersion',
      'cpuSockets', 'cpuCoresPerSocket', 'cpuLogicalProcessors', 'totalRamGb', 'freeRamGb', 'numaNodes'];
    for (const c of cols) {
      const fill = downSql.findIndex((q) => new RegExp(`^UPDATE "hyperv_hosts" SET "${c}" = ('' |0 )WHERE "${c}" IS NULL$`).test(q));
      const setNotNull = downSql.indexOf(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${c}" SET NOT NULL`);
      expect({ c, fill: fill >= 0, before: fill < setNotNull }).toEqual({ c, fill: true, before: true });
    }
  });

  it('down() re-adds the removed jsonb columns empty and drops every new table', () => {
    expect(downSql).toContain(`ALTER TABLE "hyperv_hosts" ADD COLUMN "virtualSwitches" JSONB NOT NULL DEFAULT '[]'`);
    expect(downSql).toContain(`ALTER TABLE "hyperv_vms" ADD COLUMN "virtualDisks" JSONB NOT NULL DEFAULT '[]'`);
    expect(downSql).toContain(`ALTER TABLE "hyperv_vms" ADD COLUMN "networkAdapters" JSONB NOT NULL DEFAULT '[]'`);
    for (const t of NEW_TABLES) {
      expect(after.tables.has(t)).toBe(true);
      expect(reverted.tables.has(t)).toBe(false);
    }
  });

  // ── 1794614400000: §4a contract amendments ────────────────────────────────

  it('§4a amendment: checkpointCount and host discoveredAt are NULLable with no default', () => {
    expect(table(final, 'hyperv_vms').cols.get('checkpointCount')).toEqual({ type: 'INTEGER', notNull: false });
    expect(table(final, 'hyperv_hosts').cols.get('discoveredAt')).toEqual({ type: 'TIMESTAMPTZ', notNull: false });
    // Before the follow-up they were NOT NULL with the original defaults.
    expect(table(after, 'hyperv_vms').cols.get('checkpointCount')).toEqual({ type: 'INTEGER', notNull: true, default: '0' });
    expect(table(after, 'hyperv_hosts').cols.get('discoveredAt')).toEqual({ type: 'TIMESTAMPTZ', notNull: true, default: 'NOW()' });
    // Entity side: nullable, no default.
    const vmCol = metaOf(HyperVVMEntity).findColumnWithPropertyName('checkpointCount')!;
    const hostCol = metaOf(HyperVHostEntity).findColumnWithPropertyName('discoveredAt')!;
    expect({ nullable: vmCol.isNullable, default: vmCol.default, type: expectedType(vmCol) })
      .toEqual({ nullable: true, default: undefined, type: 'INTEGER' });
    expect({ nullable: hostCol.isNullable, default: hostCol.default, type: expectedType(hostCol) })
      .toEqual({ nullable: true, default: undefined, type: 'TIMESTAMPTZ' });
  });

  it("§4a amendment: state/replicationState are plain VARCHAR without a CHECK, so 'unknown' is storable", () => {
    const vms = table(final, 'hyperv_vms');
    const meta = metaOf(HyperVVMEntity);
    for (const c of ['state', 'replicationState']) {
      expect({ c, type: vms.cols.get(c)!.type }).toEqual({ c, type: 'VARCHAR' });
      expect({ c, type: expectedType(meta.findColumnWithPropertyName(c)!) }).toEqual({ c, type: 'VARCHAR' });
      const checks = [...vms.constraints.values()].filter((d) => /^CHECK/.test(d) && d.includes(`"${c}"`));
      expect({ c, checks }).toEqual({ c, checks: [] });
    }
    expect(meta.checks.map((ch) => ch.expression).join(' ')).not.toMatch(/"(state|replicationState)"/);
  });

  it('1794614400000 up(): clears discoveredAt only for registered-only hosts, after dropping NOT NULL', () => {
    const clear = followUpUpSql.indexOf(
      'UPDATE "hyperv_hosts" SET "discoveredAt" = NULL WHERE "lastSuccessAt" IS NULL AND "hostname" IS NULL',
    );
    const dropNotNull = followUpUpSql.indexOf('ALTER TABLE "hyperv_hosts" ALTER COLUMN "discoveredAt" DROP NOT NULL');
    expect({ clear: clear >= 0, afterDropNotNull: dropNotNull >= 0 && clear > dropNotNull })
      .toEqual({ clear: true, afterDropNotNull: true });
    // Existing checkpointCount values are untouched; nothing else is updated.
    expect(followUpUpSql.filter((q) => /^UPDATE /.test(q))).toHaveLength(1);
  });

  it('1794614400000 down(): fills NULLs (0 / NOW()) before restoring defaults and NOT NULL', () => {
    const order = (fill: string, col: string, tbl: string) => {
      const f = followUpDownSql.indexOf(fill);
      const n = followUpDownSql.indexOf(`ALTER TABLE "${tbl}" ALTER COLUMN "${col}" SET NOT NULL`);
      expect({ col, fill: f >= 0, before: f < n }).toEqual({ col, fill: true, before: true });
    };
    order('UPDATE "hyperv_hosts" SET "discoveredAt" = NOW() WHERE "discoveredAt" IS NULL', 'discoveredAt', 'hyperv_hosts');
    order('UPDATE "hyperv_vms" SET "checkpointCount" = 0 WHERE "checkpointCount" IS NULL', 'checkpointCount', 'hyperv_vms');
  });

  it('1794614400000 down() restores exactly the 1794528000000 schema', () => {
    expect(snapshot(followUpReverted)).toEqual(snapshot(after));
  });

  // ── 1794700800000: no invented VM defaults ────────────────────────────────

  it('1794700800000: memoryAssignedGb is NULLable with no default; state/replicationState NOT NULL with no default', () => {
    const vms = table(final, 'hyperv_vms');
    expect(vms.cols.get('memoryAssignedGb')).toEqual({ type: 'DECIMAL(10,2)', notNull: false });
    expect(vms.cols.get('state')).toEqual({ type: 'VARCHAR', notNull: true });
    expect(vms.cols.get('replicationState')).toEqual({ type: 'VARCHAR', notNull: true });
    // Before: NOT NULL with the invented defaults.
    const prev = table(amended, 'hyperv_vms');
    expect(prev.cols.get('memoryAssignedGb')).toEqual({ type: 'DECIMAL(10,2)', notNull: true, default: '0' });
    expect(prev.cols.get('state')).toEqual({ type: 'VARCHAR', notNull: true, default: "'stopped'" });
    expect(prev.cols.get('replicationState')).toEqual({ type: 'VARCHAR', notNull: true, default: "'not-replicating'" });
    // Entity side.
    const meta = metaOf(HyperVVMEntity);
    const col = (p: string) => meta.findColumnWithPropertyName(p)!;
    expect({ nullable: col('memoryAssignedGb').isNullable, default: col('memoryAssignedGb').default, type: expectedType(col('memoryAssignedGb')) })
      .toEqual({ nullable: true, default: undefined, type: 'DECIMAL(10,2)' });
    for (const p of ['state', 'replicationState']) {
      expect({ p, nullable: col(p).isNullable, default: col(p).default }).toEqual({ p, nullable: false, default: undefined });
    }
  });

  it('1794700800000 up() touches no data', () => {
    expect(defaultsUpSql.filter((q) => !/^ALTER TABLE "hyperv_vms" ALTER COLUMN /.test(q))).toEqual([]);
  });

  it('1794700800000 down(): fills NULL memoryAssignedGb with 0 before restoring NOT NULL', () => {
    const f = defaultsDownSql.indexOf('UPDATE "hyperv_vms" SET "memoryAssignedGb" = 0 WHERE "memoryAssignedGb" IS NULL');
    const n = defaultsDownSql.indexOf('ALTER TABLE "hyperv_vms" ALTER COLUMN "memoryAssignedGb" SET NOT NULL');
    expect({ fill: f >= 0, before: f < n }).toEqual({ fill: true, before: true });
  });

  it('1794700800000 down() restores exactly the 1794614400000 schema', () => {
    expect(snapshot(defaultsReverted)).toEqual(snapshot(amended));
  });
});
