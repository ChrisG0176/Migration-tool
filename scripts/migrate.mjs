#!/usr/bin/env node
// Wraps the existing turbo-driven migration:{run,revert,generate} tasks with a
// persistent, structured audit trail (JSONL) and timing/failure reporting.
// It does not change how migrations are discovered, ordered, or executed -
// turbo still does that exactly as before. This only adds observability
// around the existing per-service `migration:*` npm scripts.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const AUDIT_LOG_DIR = join(ROOT_DIR, 'logs');
const AUDIT_LOG_PATH = join(AUDIT_LOG_DIR, 'migrations-audit.log');

const VALID_ACTIONS = ['run', 'revert', 'generate'];
const [action, ...rest] = process.argv.slice(2);

if (!VALID_ACTIONS.includes(action)) {
  console.error(`Usage: node scripts/migrate.mjs <${VALID_ACTIONS.join('|')}> [--filter <turbo-filter>]`);
  process.exit(1);
}

const filterFlagIndex = rest.indexOf('--filter');
const filter = filterFlagIndex !== -1 ? rest[filterFlagIndex + 1] : './apps/backend/*';

function actor() {
  return process.env.PWT_MS_MIGRATION_ACTOR || process.env.USER || process.env.USERNAME || 'unknown';
}

function writeAuditEntry(entry) {
  try {
    mkdirSync(AUDIT_LOG_DIR, { recursive: true });
    appendFileSync(AUDIT_LOG_PATH, `${JSON.stringify(entry)}\n`);
  } catch (err) {
    // Never let audit-log I/O failure block or fail an actual migration run.
    console.error('[migrate] WARNING: failed to write migration audit log:', err instanceof Error ? err.message : err);
  }
}

// TypeORM has no built-in protection against two concurrent migration:run/
// revert invocations racing against the same database - this advisory lock
// (a native Postgres feature, not new infrastructure) is what prevents that
// here. It is scoped to this script, not to any single service: turbo runs
// every matched service's migration task in parallel in one batch, and this
// guards the batch as a whole against a second, overlapping `npm run
// migrate:*` invocation - not against the services within one batch, which
// already only ever touch their own tables/tracking table.
const MIGRATION_LOCK_KEY = 918273645123;

async function preflight() {
  const client = new pg.Client({
    host: process.env.PWT_MS_DB_HOST || 'localhost',
    port: Number(process.env.PWT_MS_DB_PORT || 5432),
    user: process.env.PWT_MS_DB_USER || 'pwt-migration',
    password: process.env.PWT_MS_DB_PASS || 'pwt-migration_dev',
    database: process.env.PWT_MS_DB_NAME || 'pwt-migration',
    connectionTimeoutMillis: 5000,
  });

  try {
    await client.connect();
  } catch (err) {
    console.error('');
    console.error('=================================================================');
    console.error('  PRE-FLIGHT FAILED: cannot connect to the target database');
    console.error('=================================================================');
    console.error(`  host:     ${process.env.PWT_MS_DB_HOST || 'localhost'}:${process.env.PWT_MS_DB_PORT || 5432}`);
    console.error(`  database: ${process.env.PWT_MS_DB_NAME || 'pwt-migration'}`);
    const detail = Array.isArray(err?.errors) ? err.errors.map((e) => e.message).join('; ') : (err instanceof Error ? err.message : String(err));
    console.error(`  ${detail || err?.code || 'unknown connection error'}`);
    console.error('');
    console.error('  Refusing to spawn per-service migration processes against an unreachable');
    console.error('  database - this avoids one redundant connection-failure stack trace per');
    console.error('  service, all discovering the same problem independently.');
    console.error('=================================================================');
    process.exit(1);
  }

  const lockResult = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [MIGRATION_LOCK_KEY]);
  if (!lockResult.rows[0].acquired) {
    console.error('');
    console.error('=================================================================');
    console.error('  PRE-FLIGHT FAILED: another migration run is already in progress');
    console.error('=================================================================');
    console.error('  Another process is holding the migration advisory lock on this database.');
    console.error('  Wait for it to finish, then retry.');
    console.error('=================================================================');
    await client.end();
    process.exit(1);
  }

  return client; // caller must call client.end() when done - this releases the session-scoped lock
}

const npmScript = `migration:${action}`;
const startedAt = new Date();
const startHr = process.hrtime.bigint();
const runId = `${startedAt.getTime()}-${Math.round(Math.random() * 1e6)}`;

const startEntry = {
  timestamp: startedAt.toISOString(),
  level: 'info',
  event: 'migration.start',
  runId,
  action,
  filter,
  actor: actor(),
  ci: Boolean(process.env.CI),
  host: process.env.PWT_MS_DB_HOST || 'localhost',
};
console.log(JSON.stringify(startEntry));
writeAuditEntry(startEntry);

let lockClient = null;
if (action === 'run' || action === 'revert') {
  lockClient = await preflight();
  console.log('[migrate] pre-flight OK: database reachable, migration lock acquired.');
}

// shell: true is required on Windows for spawnSync to find npx (npx.cmd) -
// confirmed by testing without it (ENOENT). Node's DEP0190 flags passing an
// args array together with shell: true as unsafe (args are concatenated,
// not escaped) - build a single, explicitly-quoted command string instead,
// which is Node's own documented mitigation.
const escapedFilter = filter.replace(/"/g, '\\"');
const result = spawnSync(`npx turbo run ${npmScript} --filter="${escapedFilter}"`, {
  cwd: ROOT_DIR,
  stdio: 'inherit',
  shell: true,
});

if (lockClient) {
  await lockClient.end();
}

const durationMs = Math.round(Number(process.hrtime.bigint() - startHr) / 1e6);
const finishedAt = new Date();
const exitCode = result.status ?? 1;
const success = exitCode === 0;

const finishEntry = {
  timestamp: finishedAt.toISOString(),
  level: success ? 'info' : 'error',
  event: success ? 'migration.success' : 'migration.failure',
  runId,
  action,
  filter,
  actor: actor(),
  ci: Boolean(process.env.CI),
  host: process.env.PWT_MS_DB_HOST || 'localhost',
  exitCode,
  durationMs,
};
console.log(JSON.stringify(finishEntry));
writeAuditEntry(finishEntry);

if (!success) {
  console.error('');
  console.error('=================================================================');
  console.error(`  MIGRATION ${action.toUpperCase()} FAILED (exit code ${exitCode})`);
  console.error(`  filter:      ${filter}`);
  console.error(`  duration:    ${durationMs}ms`);
  console.error(`  run id:      ${runId}`);
  console.error(`  audit log:   ${AUDIT_LOG_PATH}`);
  console.error('=================================================================');
}

process.exit(exitCode);
