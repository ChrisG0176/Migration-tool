#!/usr/bin/env node
// Automated rollback-correctness drill: apply every service's migrations,
// seed a representative row into the table each service's most recent
// migration creates (and, for services with more than one migration, into
// the *prior* migration's table too), revert (each service's last
// migration only - this is exactly what `typeorm migration:revert` does),
// verify integrity, reapply, and verify integrity again.
//
// "Verify integrity" means: the reverted migration's own table is gone and
// no longer recorded as applied; an EARLIER migration's table and its seed
// row are untouched (proves revert only undid the last step, not
// everything); and after reapply, the table is back and recorded as
// applied again.
//
// This is intentionally destructive (seeds data, reverts real migrations,
// reapplies them) and must only ever run against a disposable database -
// never anywhere that looks like production or a shared dev environment.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

const DB_HOST = process.env.PWT_MS_DB_HOST || 'localhost';
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', 'host.docker.internal']);
const isCI = process.env.CI === 'true' || process.env.CI === '1';

if (!ALLOWED_HOSTS.has(DB_HOST) && !isCI) {
  console.error(`[verify-rollback] REFUSING to run: PWT_MS_DB_HOST='${DB_HOST}' is not in the local/dev allowlist and CI is not set.`);
  console.error('This script seeds data into, reverts, and reapplies real migrations - it must only run against a disposable database.');
  process.exit(1);
}

const MIGRATION_FILE_RE = /^(\d+)-([A-Za-z0-9]+)\.ts$/;

function discoverServices() {
  const backendRoot = join(ROOT_DIR, 'apps', 'backend');
  const services = [];
  for (const svc of readdirSync(backendRoot)) {
    const migrationsDir = join(backendRoot, svc, 'src', 'migrations');
    const dataSourcePath = join(backendRoot, svc, 'src', 'data-source.ts');
    try {
      if (statSync(migrationsDir).isDirectory() && statSync(dataSourcePath).isFile()) {
        services.push({ name: svc, migrationsDir, dataSourcePath });
      }
    } catch {
      // no own database (e.g. gateway) - not part of this drill
    }
  }
  return services;
}

function listMigrationFilesSorted(migrationsDir) {
  return readdirSync(migrationsDir)
    .map((filename) => ({ filename, match: filename.match(MIGRATION_FILE_RE) }))
    .filter((f) => f.match)
    .map((f) => ({
      filename: f.filename,
      path: join(migrationsDir, f.filename),
      timestamp: f.match[1],
      baseName: f.match[2],
    }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function firstCreateTableName(fileContent) {
  const m = fileContent.match(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+"([^"]+)"/);
  return m ? m[1] : null;
}

function extractMigrationsTableName(dataSourceContent) {
  const m = dataSourceContent.match(/migrationsTableName:\s*['"]([^'"]+)['"]/);
  return m ? m[1] : null;
}

function runNpmScript(scriptName) {
  console.log(`[verify-rollback] running: npm run ${scriptName}`);
  const result = spawnSync('npm', ['run', scriptName], { cwd: ROOT_DIR, stdio: 'inherit', shell: true });
  return result.status ?? 1;
}

async function tableExists(client, table) {
  const res = await client.query('SELECT 1 FROM information_schema.tables WHERE table_name = $1', [table]);
  return res.rowCount > 0;
}

function synthesizeValue(dataType) {
  switch (dataType) {
    case 'uuid':
      return '00000000-0000-0000-0000-000000000001';
    case 'integer':
    case 'bigint':
    case 'smallint':
    case 'numeric':
      return 0;
    case 'boolean':
      return false;
    case 'timestamp with time zone':
    case 'timestamp without time zone':
      return new Date();
    case 'jsonb':
    case 'json':
      return '{}';
    default:
      return 'rollback-verification-seed';
  }
}

async function seedRow(client, table) {
  const cols = await client.query(
    `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`,
    [table],
  );
  const insertCols = [];
  const insertVals = [];
  for (const col of cols.rows) {
    if (col.is_nullable === 'NO' && col.column_default === null) {
      insertCols.push(`"${col.column_name}"`);
      insertVals.push(synthesizeValue(col.data_type));
    }
  }
  if (insertCols.length === 0) {
    await client.query(`INSERT INTO "${table}" DEFAULT VALUES`);
  } else {
    const placeholders = insertVals.map((_, i) => `$${i + 1}`).join(', ');
    await client.query(`INSERT INTO "${table}" (${insertCols.join(', ')}) VALUES (${placeholders})`, insertVals);
  }
}

function fail(errorsOrMsg, label) {
  console.error('');
  console.error('=================================================================');
  console.error(`  ROLLBACK VERIFICATION ${label}`);
  console.error('=================================================================');
  const list = Array.isArray(errorsOrMsg) ? errorsOrMsg : [errorsOrMsg];
  for (const e of list) console.error(`  - ${e}`);
  process.exit(1);
}

async function main() {
  const services = discoverServices();
  const plan = [];

  for (const svc of services) {
    const files = listMigrationFilesSorted(svc.migrationsDir);
    if (files.length === 0) continue;
    const last = files[files.length - 1];
    const prior = files.length > 1 ? files[files.length - 2] : null;

    const tableUnderTest = firstCreateTableName(readFileSync(last.path, 'utf8'));
    const priorTable = prior ? firstCreateTableName(readFileSync(prior.path, 'utf8')) : null;
    const trackingTable = extractMigrationsTableName(readFileSync(svc.dataSourcePath, 'utf8'));

    if (!tableUnderTest || !trackingTable) {
      fail(`${svc.name}: could not determine table-under-test or migrationsTableName - refusing to guess`, 'SETUP FAILED');
    }

    plan.push({
      name: svc.name,
      tableUnderTest,
      priorTable,
      trackingTable,
      lastMigrationName: `${last.baseName}${last.timestamp}`,
    });
  }

  console.log(`[verify-rollback] Testing ${plan.length} service(s): ${plan.map((p) => p.name).join(', ')}`);

  const client = new pg.Client({
    host: DB_HOST,
    port: Number(process.env.PWT_MS_DB_PORT || 5432),
    user: process.env.PWT_MS_DB_USER || 'pwt-migration',
    password: process.env.PWT_MS_DB_PASS || 'pwt-migration_dev',
    database: process.env.PWT_MS_DB_NAME || 'pwt-migration',
  });
  await client.connect();

  try {
    console.log('[verify-rollback] seeding representative rows...');
    for (const p of plan) {
      await seedRow(client, p.tableUnderTest);
      if (p.priorTable) await seedRow(client, p.priorTable);
    }

    for (const p of plan) {
      const res = await client.query(`SELECT name FROM "${p.trackingTable}" ORDER BY id`);
      p.beforeRevertNames = res.rows.map((r) => r.name);
    }

    if (runNpmScript('migrate:revert') !== 0) fail('npm run migrate:revert exited non-zero', 'REVERT FAILED');

    const postRevertErrors = [];
    for (const p of plan) {
      if (await tableExists(client, p.tableUnderTest)) {
        postRevertErrors.push(`${p.name}: table "${p.tableUnderTest}" still exists after reverting its owning migration ('${p.lastMigrationName}')`);
      }

      const res = await client.query(`SELECT name FROM "${p.trackingTable}" ORDER BY id`);
      const afterNames = res.rows.map((r) => r.name);
      if (afterNames.length !== p.beforeRevertNames.length - 1) {
        postRevertErrors.push(`${p.name}: expected ${p.beforeRevertNames.length - 1} tracked migration(s) after revert, found ${afterNames.length}`);
      }
      if (afterNames.includes(p.lastMigrationName)) {
        postRevertErrors.push(`${p.name}: reverted migration '${p.lastMigrationName}' is still recorded as applied in "${p.trackingTable}"`);
      }

      if (p.priorTable) {
        if (!(await tableExists(client, p.priorTable))) {
          postRevertErrors.push(`${p.name}: earlier migration's table "${p.priorTable}" was incorrectly dropped by reverting only the last migration`);
        } else {
          const cnt = await client.query(`SELECT count(*) FROM "${p.priorTable}"`);
          if (Number(cnt.rows[0].count) === 0) {
            postRevertErrors.push(`${p.name}: seed row in earlier migration's table "${p.priorTable}" was lost during revert of a later migration`);
          }
        }
      }
    }
    if (postRevertErrors.length > 0) fail(postRevertErrors, 'FAILED AFTER REVERT');

    if (runNpmScript('migrate:all') !== 0) fail('npm run migrate:all (reapply) exited non-zero', 'REAPPLY FAILED');

    const postReapplyErrors = [];
    for (const p of plan) {
      if (!(await tableExists(client, p.tableUnderTest))) {
        postReapplyErrors.push(`${p.name}: table "${p.tableUnderTest}" was not recreated after reapplying migration '${p.lastMigrationName}'`);
      }
      const res = await client.query(`SELECT name FROM "${p.trackingTable}" ORDER BY id`);
      const names = res.rows.map((r) => r.name);
      if (!names.includes(p.lastMigrationName)) {
        postReapplyErrors.push(`${p.name}: reapplied migration '${p.lastMigrationName}' is not recorded as applied in "${p.trackingTable}"`);
      }
    }
    if (postReapplyErrors.length > 0) fail(postReapplyErrors, 'FAILED AFTER REAPPLY');

    console.log(`[verify-rollback] OK - revert + reapply verified for ${plan.length} service(s).`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[verify-rollback] Unexpected error:', err);
  process.exit(1);
});
