/**
 * DB-free parity check for the M2 physical server schema (IMPLEMENTATION_PLAN §4b, ADR-012).
 *
 * Replays every migration-center migration up to and including
 * 1794787200000-AddPhysicalRegistrationAndInventory into an in-memory schema model
 * (tables → columns/constraints, indexes) via a recording QueryRunner, then checks:
 * - entity metadata vs the final schema (columns, nullability, defaults, types of new
 *   columns, PK/FK names incl. ON DELETE, checks, indexes);
 * - down() restores exactly the schema before up();
 * - backfill/dedupe SQL runs before the unique index, and down() fills NULLs before
 *   restoring NOT NULL.
 * Same model as the M1 spec (hyperv-inventory/entities/__tests__/hyperv-inventory-schema.spec.ts).
 * The real up/down drill against Postgres is scripts/verify-rollback.mjs (CI).
 */
import 'reflect-metadata';
import { DataSource, EntityMetadata, MigrationInterface, QueryRunner } from 'typeorm';
import { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';
import { StandaloneServerEntity } from '../standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from '../standalone-discovery-run.entity';
import { ManagedCredentialEntity } from '../../../credentials/entities/managed-credential.entity';
import { InitialSchema1719446400000 } from '../../../migrations/1719446400000-InitialSchema';
import { AddManagedCredentialsAndAuditEvents1794441600000 } from '../../../migrations/1794441600000-AddManagedCredentialsAndAuditEvents';
import { AddHyperVRegistrationAndStableInventory1794528000000 } from '../../../migrations/1794528000000-AddHyperVRegistrationAndStableInventory';
import { MakeHyperVDiscoveryFieldsNullable1794614400000 } from '../../../migrations/1794614400000-MakeHyperVDiscoveryFieldsNullable';
import { RemoveInventedHyperVVmDefaults1794700800000 } from '../../../migrations/1794700800000-RemoveInventedHyperVVmDefaults';
import { AddPhysicalRegistrationAndInventory1794787200000 } from '../../../migrations/1794787200000-AddPhysicalRegistrationAndInventory';
import { AddInventoryTenant1795046400000 } from '../../../migrations/1795046400000-AddInventoryTenant';
import { AddStandaloneDiscoveryRunTenant1797350400000 } from '../../../migrations/1797350400000-AddStandaloneDiscoveryRunTenant';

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

const ENTITIES = [StandaloneServerEntity, StandaloneDiscoveryRunEntity];
/** Indexes declared with `synchronize: false` because TypeORM cannot express them. */
const CUSTOM_INDEXES: Record<string, string> = {
  UQ_standalone_servers_project_address:
    'CREATE UNIQUE INDEX "UQ_standalone_servers_project_address" ON "standalone_servers" ("migrationProjectId", lower("address"))',
  IDX_standalone_discovery_runs_server_queuedAt:
    'CREATE INDEX "IDX_standalone_discovery_runs_server_queuedAt" ON "standalone_discovery_runs" ("serverId", "queuedAt" DESC)',
};
const DISCOVERED_TEXT = ['hostname', 'osName', 'osVersion', 'cpuModel'];
const DISCOVERED_NUMERIC: Record<string, string> = { cpuCores: '1', cpuLogicalProcessors: '1', totalRamGb: '0', totalDiskGb: '0' };
const LEGACY_JSONB = [
  'disks', 'networkInterfaces', 'windowsRoles', 'windowsFeatures', 'installedSoftware', 'runningServices',
  'scheduledTasks', 'certificates', 'localUsers', 'localGroups', 'networkShares', 'printers', 'iisConfig', 'sqlInstances',
];

describe('Physical server schema (M2-03)', () => {
  let ds: DataSource;
  /** After every earlier migration (M1 final). */
  let before: Schema;
  /** After 1794787200000; this is what the entities must match. */
  let after: Schema;
  let reverted: Schema;
  let upSql: string[];
  let downSql: string[];

  beforeAll(async () => {
    ds = new DataSource({ type: 'postgres', entities: [...ENTITIES, ManagedCredentialEntity] });
    await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();

    const schema: Schema = { tables: new Map(), indexes: new Map() };
    const prior: MigrationInterface[] = [
      new InitialSchema1719446400000(),
      new AddManagedCredentialsAndAuditEvents1794441600000(),
      new AddHyperVRegistrationAndStableInventory1794528000000(),
      new MakeHyperVDiscoveryFieldsNullable1794614400000(),
      new RemoveInventedHyperVVmDefaults1794700800000(),
    ];
    for (const m of prior) for (const q of await record((r) => m.up(r))) apply(schema, q);
    before = clone(schema);
    const tenant = new AddInventoryTenant1795046400000();
    const tenantUpSql = await record((r) => tenant.up(r));
    for (const q of tenantUpSql) apply(schema, q);
    const migration = new AddPhysicalRegistrationAndInventory1794787200000();
    upSql = await record((r) => migration.up(r));
    for (const q of upSql) apply(schema, q);
    after = clone(schema);

    const discoveryRunTenant = new AddStandaloneDiscoveryRunTenant1797350400000();
    const discoveryRunTenantUpSql = await record((r) => discoveryRunTenant.up(r));
    for (const q of discoveryRunTenantUpSql) apply(schema, q);
    after = clone(schema);

    const discoveryRunTenantDownSql = await record((r) => discoveryRunTenant.down(r));
    for (const q of discoveryRunTenantDownSql) apply(schema, q);

    downSql = await record((r) => migration.down(r));
    for (const q of downSql) apply(schema, q);
    const tenantDownSql = await record((r) => tenant.down(r));
    for (const q of tenantDownSql) apply(schema, q);
    reverted = schema;
  });

  const metaOf = (e: Function) => ds.getMetadata(e);

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: columns, nullability and defaults match the migrated schema', (_n, entity) => {
    const meta = metaOf(entity);
    const t = table(after, meta.tableName);
    expect([...t.cols.keys()].sort()).toEqual(meta.columns.map((c) => c.databaseName).sort());
    for (const c of meta.columns) {
      const col = t.cols.get(c.databaseName)!;
      expect({ col: c.databaseName, notNull: col.notNull }).toEqual({ col: c.databaseName, notNull: !c.isNullable });
      if (c.isGenerated || c.isCreateDate || c.isUpdateDate) continue;
      expect({ col: c.databaseName, default: col.default?.toUpperCase() })
        .toEqual({ col: c.databaseName, default: expectedDefault(c)?.toUpperCase() });
    }
  });

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: SQL types of every column added or changed in M2 match the entity', (_n, entity) => {
    const meta = metaOf(entity);
    const prev = before.tables.get(meta.tableName);
    const t = table(after, meta.tableName);
    const changed = new Set([...DISCOVERED_TEXT, ...Object.keys(DISCOVERED_NUMERIC), 'domainJoined', 'discoveredAt']);
    const cols = meta.columns.filter((c) => !prev?.cols.has(c.databaseName) || (prev && changed.has(c.databaseName)));
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) {
      const actualType = t.cols.get(c.databaseName)!.type.replace(/^CHARACTER VARYING/i, 'VARCHAR');
      expect({ col: c.databaseName, type: actualType })
        .toEqual({ col: c.databaseName, type: expectedType(c) });
    }
  });

  it.each(ENTITIES.map((e) => [e.name, e] as const))('%s: PK, FKs, uniques, checks and indexes are named and defined identically', (_n, entity) => {
    const meta = metaOf(entity);
    const t = table(after, meta.tableName);
    const pkName = meta.primaryColumns[0].primaryKeyConstraintName;
    expect(pkName).toBe(`PK_${meta.tableName}`);
    expect(t.constraints.get(pkName!)).toBe('PRIMARY KEY ("id")');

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

    const dbIndexes = [...after.indexes].filter(([, q]) => q.includes(` ON "${meta.tableName}" `)).map(([n]) => n).sort();
    expect(meta.indices.map((i) => i.name).sort()).toEqual(dbIndexes);
    for (const idx of meta.indices) {
      if (CUSTOM_INDEXES[idx.name]) {
        expect(idx.synchronize).toBe(false);
        expect(after.indexes.get(idx.name)).toBe(CUSTOM_INDEXES[idx.name]);
      } else {
        const cols = idx.columns.map((c) => `"${c.databaseName}"`).join(', ');
        expect(after.indexes.get(idx.name)).toBe(`CREATE INDEX "${idx.name}" ON "${meta.tableName}" (${cols})`);
      }
    }
  });

  it('§4b: FK actions — credential RESTRICT, runs CASCADE', () => {
    expect(table(after, 'standalone_servers').constraints.get('FK_standalone_servers_credential'))
      .toBe('FOREIGN KEY ("credentialId") REFERENCES "managed_credentials"("id") ON DELETE RESTRICT');
    expect(table(after, 'standalone_discovery_runs').constraints.get('FK_standalone_discovery_runs_server'))
      .toBe('FOREIGN KEY ("serverId") REFERENCES "standalone_servers"("id") ON DELETE CASCADE');
  });

  it('§4b: osFamily CHECK, registration defaults and findings defaults', () => {
    const s = table(after, 'standalone_servers');
    expect(s.constraints.get('CHK_standalone_servers_osFamily')).toBe(`CHECK ("osFamily" IN ('windows', 'linux'))`);
    expect(s.cols.get('address')).toEqual({ type: 'VARCHAR(255)', notNull: true });
    expect(s.cols.get('osFamily')).toEqual({ type: 'VARCHAR(16)', notNull: false });
    expect(s.cols.get('credentialId')).toEqual({ type: 'UUID', notNull: false });
    expect(s.cols.get('port')).toEqual({ type: 'INTEGER', notNull: false });
    expect(s.cols.get('winrmScheme')).toEqual({ type: 'VARCHAR(5)', notNull: true, default: "'https'" });
    expect(s.cols.get('verifyCert')).toEqual({ type: 'BOOLEAN', notNull: true, default: 'TRUE' });
    expect(s.cols.get('useSudo')).toEqual({ type: 'BOOLEAN', notNull: true, default: 'FALSE' });
    expect(s.cols.get('sshHostKeySha256')).toEqual({ type: 'VARCHAR(128)', notNull: false });
    expect(s.cols.get('connectionStatus')).toEqual({ type: 'VARCHAR(32)', notNull: true, default: "'unknown'" });
    expect(s.cols.get('inventory')).toEqual({ type: 'JSONB', notNull: false });
    expect(s.cols.get('findings')).toEqual({ type: 'JSONB', notNull: true, default: "'[]'" });
    expect(s.cols.get('blockerCount')).toEqual({ type: 'INTEGER', notNull: true, default: '0' });
    for (const c of ['bootMode', 'secureBootEnabled', 'tpmPresent', 'tpmVersion', 'manufacturer', 'model', 'serialNumber',
      'isVirtual', 'virtualPlatform', 'architecture', 'kernelVersion', 'hasLvm', 'hasSoftwareRaid', 'hasDynamicDisks',
      'bootDiskPartitionStyle', 'findingsRulesVersion', 'findingsEvaluatedAt', 'lastAttemptAt', 'lastSuccessAt',
      'lastErrorType', 'lastErrorMessage', 'lastRunId']) {
      expect({ c, notNull: s.cols.get(c)?.notNull, default: s.cols.get(c)?.default }).toEqual({ c, notNull: false, default: undefined });
    }
  });

  it('§4b: discovered columns are NULLable without invented defaults; legacy jsonb columns are kept', () => {
    const s = table(after, 'standalone_servers');
    const prev = table(before, 'standalone_servers');
    for (const c of DISCOVERED_TEXT) {
      expect({ c, before: prev.cols.get(c)!.notNull, after: s.cols.get(c) }).toEqual({ c, before: true, after: { type: 'VARCHAR', notNull: false } });
    }
    for (const [c, def] of Object.entries(DISCOVERED_NUMERIC)) {
      expect({ c, before: prev.cols.get(c)!.default }).toEqual({ c, before: def });
      expect({ c, ...s.cols.get(c) }).toEqual({ c, type: expect.any(String), notNull: false });
    }
    expect(s.cols.get('domainJoined')).toEqual({ type: 'BOOLEAN', notNull: false });
    expect(s.cols.get('discoveredAt')).toEqual({ type: 'TIMESTAMPTZ', notNull: false });
    for (const c of LEGACY_JSONB) expect({ c, kept: s.cols.get(c) }).toEqual({ c, kept: prev.cols.get(c) });
  });

  it('§4b: runs.migrationProjectId has the same type as standalone_servers.migrationProjectId', () => {
    const server = table(after, 'standalone_servers').cols.get('migrationProjectId')!;
    const run = table(after, 'standalone_discovery_runs').cols.get('migrationProjectId')!;
    expect(run).toEqual(server);
    expect(run.type).toBe('VARCHAR');
    const runs = table(after, 'standalone_discovery_runs');
    for (const c of ['diskCount', 'findingsCount', 'blockerCount']) {
      expect({ c, col: runs.cols.get(c) }).toEqual({ c, col: { type: 'INTEGER', notNull: false } });
    }
  });

  it('up(): address/osFamily backfill and dedupe run before the unique index', () => {
    const at = (re: RegExp) => {
      const i = upSql.findIndex((q) => re.test(q));
      expect({ re: String(re), found: i >= 0 }).toEqual({ re: String(re), found: true });
      return i;
    };
    const order = [
      at(/^ALTER TABLE "standalone_servers" ADD COLUMN "address" VARCHAR\(255\)$/),
      at(/^DO \$\$.*NULLIF\(btrim\("fqdn"\), ''\) IS NULL AND NULLIF\(btrim\("hostname"\), ''\) IS NULL.*RAISE NOTICE/),
      at(/^UPDATE "standalone_servers" SET "address" = COALESCE\( NULLIF\(btrim\("fqdn"\), ''\), NULLIF\(btrim\("hostname"\), ''\), "id"::text \) WHERE "address" IS NULL$/),
      at(/^ALTER TABLE "standalone_servers" ALTER COLUMN "address" SET NOT NULL$/),
      at(/^UPDATE "standalone_servers" SET "osFamily" = "osType" WHERE "osType" IN \('windows', 'linux'\)$/),
      at(/^DO \$\$.*DELETE FROM "standalone_servers".*PARTITION BY "migrationProjectId", lower\("address"\) ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC.*rn > 1.*RAISE NOTICE/),
      at(/^CREATE UNIQUE INDEX "UQ_standalone_servers_project_address"/),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const firstUnique = upSql.findIndex((q) => /UNIQUE/.test(q) && !/^DO \$\$/.test(q));
    expect(firstUnique).toBe(order[6]);
    // up() only ever deletes inside the dedupe block (ADR-012: no delete-and-recreate).
    expect(upSql.filter((q) => /\bDELETE FROM\b|\bDROP (TABLE|COLUMN)\b/.test(q))).toHaveLength(1);
  });

  it('down() restores exactly the pre-up schema', () => {
    expect(snapshot(reverted)).toEqual(snapshot(before));
  });

  it('down() fills NULLs with the old defaults before restoring NOT NULL', () => {
    const fills: Array<[string, RegExp]> = [
      ...DISCOVERED_TEXT.map((c) => [c, new RegExp(`^UPDATE "standalone_servers" SET "${c}" = '' WHERE "${c}" IS NULL$`)] as [string, RegExp]),
      ...Object.entries(DISCOVERED_NUMERIC).map(([c, d]) => [c, new RegExp(`^UPDATE "standalone_servers" SET "${c}" = ${d} WHERE "${c}" IS NULL$`)] as [string, RegExp]),
      ['domainJoined', /^UPDATE "standalone_servers" SET "domainJoined" = FALSE WHERE "domainJoined" IS NULL$/],
      ['discoveredAt', /^UPDATE "standalone_servers" SET "discoveredAt" = NOW\(\) WHERE "discoveredAt" IS NULL$/],
    ];
    for (const [c, re] of fills) {
      const fill = downSql.findIndex((q) => re.test(q));
      const setNotNull = downSql.indexOf(`ALTER TABLE "standalone_servers" ALTER COLUMN "${c}" SET NOT NULL`);
      expect({ c, fill: fill >= 0, before: fill < setNotNull }).toEqual({ c, fill: true, before: true });
    }
  });

  it('down() fills hostname from address before dropping address', () => {
    const fill = downSql.indexOf('UPDATE "standalone_servers" SET "hostname" = "address" WHERE "hostname" IS NULL');
    const blank = downSql.indexOf(`UPDATE "standalone_servers" SET "hostname" = '' WHERE "hostname" IS NULL`);
    const drop = downSql.indexOf('ALTER TABLE "standalone_servers" DROP COLUMN IF EXISTS "address"');
    expect({ fill: fill >= 0, beforeBlank: fill < blank, beforeDrop: fill < drop })
      .toEqual({ fill: true, beforeBlank: true, beforeDrop: true });
  });

  it('down() drops the runs table and every added column', () => {
    expect(after.tables.has('standalone_discovery_runs')).toBe(true);
    expect(reverted.tables.has('standalone_discovery_runs')).toBe(false);
    const added = [...table(after, 'standalone_servers').cols.keys()].filter((c) => !table(before, 'standalone_servers').cols.has(c));
    expect(added.length).toBeGreaterThan(30);
    for (const c of added) expect({ c, present: table(reverted, 'standalone_servers').cols.has(c) }).toEqual({ c, present: false });
  });
});
