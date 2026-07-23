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

const result = spawnSync('npx', ['turbo', 'run', npmScript, `--filter=${filter}`], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
  shell: true,
});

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
