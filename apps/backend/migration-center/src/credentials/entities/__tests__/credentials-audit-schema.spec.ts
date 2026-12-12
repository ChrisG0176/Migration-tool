/**
 * DB-free parity check between the M0-04/M0-06 entities and their migration.
 * Builds TypeORM metadata without connecting and runs up()/down() against a
 * recording QueryRunner. The real up/down drill against Postgres is
 * scripts/verify-rollback.mjs (CI).
 */
import 'reflect-metadata';
import { DataSource, QueryRunner } from 'typeorm';
import { ManagedCredentialEntity } from '../managed-credential.entity';
import { AuditEventEntity } from '../../../audit/entities/audit-event.entity';
import { AddManagedCredentialsAndAuditEvents1794441600000 } from '../../../migrations/1794441600000-AddManagedCredentialsAndAuditEvents';
import { AddManagedCredentialTenant1794960000000 } from '../../../migrations/1794960000000-AddManagedCredentialTenant';

function recordingRunner(): { runner: QueryRunner; sql: string[] } {
  const sql: string[] = [];
  const runner = { query: async (q: string) => { sql.push(q.replace(/\s+/g, ' ').trim()); } } as unknown as QueryRunner;
  return { runner, sql };
}

/** Parses `"col" TYPE ...` lines of a CREATE TABLE statement. */
function columnsOf(createSql: string): Map<string, string> {
  const body = createSql.slice(createSql.indexOf('(') + 1, createSql.lastIndexOf(')'));
  const cols = new Map<string, string>();
  for (const part of body.split(/,(?![^(]*\))/)) {
    const m = part.trim().match(/^"(\w+)"\s+(.*)$/);
    if (m) cols.set(m[1], m[2]);
  }
  return cols;
}

describe('managed_credentials / audit_events schema', () => {
  let ds: DataSource;
  let upSql: string[];
  let downSql: string[];

  beforeAll(async () => {
    ds = new DataSource({ type: 'postgres', entities: [ManagedCredentialEntity, AuditEventEntity] });
    await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    const migration = new AddManagedCredentialsAndAuditEvents1794441600000();
    const tenantMigration = new AddManagedCredentialTenant1794960000000();
    const up = recordingRunner();
    await migration.up(up.runner);
    await tenantMigration.up(up.runner);
    upSql = up.sql;
    const down = recordingRunner();
    await tenantMigration.down(down.runner);
    await migration.down(down.runner);
    downSql = down.sql;
  });

  const createFor = (table: string) => upSql.find((s) => s.startsWith(`CREATE TABLE "${table}"`))!;

  it.each([
    ['managed_credentials', ManagedCredentialEntity],
    ['audit_events', AuditEventEntity],
  ])('%s: migration columns match entity columns (name, nullability)', (table, entity) => {
    const meta = ds.getMetadata(entity as Function);
    expect(meta.tableName).toBe(table);
    const cols = columnsOf(createFor(table));
    if (table === 'managed_credentials' && upSql.some((s) => s.includes('ADD "tenantId"'))) {
      cols.set('tenantId', 'VARCHAR(128)');
    }
    expect([...cols.keys()].sort()).toEqual(meta.columns.map((c) => c.databaseName).sort());
    for (const c of meta.columns) {
      const def = cols.get(c.databaseName)!;
      expect({ col: c.databaseName, notNull: /NOT NULL/.test(def) }).toEqual({ col: c.databaseName, notNull: !c.isNullable });
    }
  });

  it('managed_credentials id has no DB default (app-generated, part of the AAD)', () => {
    expect(columnsOf(createFor('managed_credentials')).get('id')).toBe('UUID NOT NULL');
    const id = ds.getMetadata(ManagedCredentialEntity).primaryColumns[0];
    expect(id.generationStrategy).toBeUndefined();
    expect(id.default).toBeUndefined();
  });

  it('managed_credentials constraints and indexes are named identically in entity and migration', () => {
    const meta = ds.getMetadata(ManagedCredentialEntity);
    const create = createFor('managed_credentials');
    expect(meta.uniques.map((u) => u.name)).toEqual(['UQ_managed_credentials_name']);
    expect(create).toContain('CONSTRAINT "UQ_managed_credentials_name" UNIQUE ("name")');
    expect(meta.checks.map((c) => c.name)).toEqual(['CHK_managed_credentials_kind']);
    expect(create).toContain(`CHECK ("kind" IN ('winrm', 'ssh-password', 'ssh-key'))`);
    for (const idx of meta.indices) {
      const cols = idx.columns.map((c) => `"${c.databaseName}"`).join(', ');
      expect(upSql).toContain(`CREATE INDEX "${idx.name}" ON "managed_credentials" (${cols})`);
    }
    expect(meta.indices.map((i) => i.name).sort()).toEqual([
      'IDX_managed_credentials_keyVersion', 'IDX_managed_credentials_migrationProjectId', 'IDX_managed_credentials_tenantId',
    ]);
  });

  it('audit_events constraints and indexes are named identically in entity and migration', () => {
    const meta = ds.getMetadata(AuditEventEntity);
    expect(meta.checks.map((c) => c.name)).toEqual(['CHK_audit_events_outcome']);
    expect(createFor('audit_events')).toContain(`CHECK ("outcome" IN ('success', 'failure', 'denied'))`);
    expect(meta.indices.map((i) => i.name).sort()).toEqual([
      'IDX_audit_events_action', 'IDX_audit_events_target', 'IDX_audit_events_timestamp',
    ]);
    for (const idx of meta.indices) {
      const cols = idx.columns.map((c) => `"${c.databaseName}"`).join(', ');
      expect(upSql).toContain(`CREATE INDEX "${idx.name}" ON "audit_events" (${cols})`);
    }
    const cols = columnsOf(createFor('audit_events'));
    expect(cols.get('actorRoles')).toBe(`JSONB NOT NULL DEFAULT '[]'`);
    expect(cols.get('details')).toBe(`JSONB NOT NULL DEFAULT '{}'`);
  });

  it('down() drops every index and table created by up()', () => {
    const createdTables = upSql.map((s) => s.match(/^CREATE TABLE "(\w+)"/)?.[1]).filter(Boolean);
    const createdIndexes = upSql.map((s) => s.match(/^CREATE INDEX "(\w+)"/)?.[1]).filter(Boolean);
    for (const t of createdTables) expect(downSql).toContain(`DROP TABLE IF EXISTS "${t}"`);
    for (const i of createdIndexes) expect(downSql).toContain(`DROP INDEX IF EXISTS "${i}"`);
    expect(downSql).toContain('ALTER TABLE "managed_credentials" DROP COLUMN "tenantId"');
    expect(downSql).toHaveLength(createdTables.length + createdIndexes.length + 1);
  });
});
