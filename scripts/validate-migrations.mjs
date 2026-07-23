#!/usr/bin/env node
// Static, DB-free validation of migration well-formedness and registration
// safety. This exists because migration discovery here is glob-based
// (`migrations: ['src/migrations/**/*.ts']` per service) rather than an
// explicit registry file - so there is no single place a migration can be
// "missing from," but two real failure modes are still possible and were
// previously unguarded:
//
//   1. A migration file, its exported class name, and its `name` field
//      drifting out of sync (TypeORM tracks applied migrations by the
//      `name` field, not the filename - a mismatch here can cause a
//      migration to silently re-run or never be recognized as applied).
//   2. Two services' data-source.ts files sharing a migrationsTableName -
//      exactly the collision bug fixed in commit 76eb052. This script
//      guards against that regressing.
//
// Runs with zero external dependencies against the source tree only - no
// database connection required. Intended to run in CI before the real
// migration-check job (which does touch a real Postgres instance).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

const errors = [];

function findFiles(dir, predicate, results = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      findFiles(full, predicate, results);
    } else if (predicate(entry)) {
      results.push(full);
    }
  }
  return results;
}

function findDataSourceFiles() {
  const backendRoot = join(ROOT_DIR, 'apps', 'backend');
  const dataSources = [];
  for (const svc of readdirSync(backendRoot)) {
    const candidate = join(backendRoot, svc, 'src', 'data-source.ts');
    try {
      if (statSync(candidate).isFile()) dataSources.push(candidate);
    } catch {
      // service has no own database (e.g. gateway) - not an error
    }
  }
  const legacyDbPackage = join(ROOT_DIR, 'packages', 'database', 'src', 'data-source.ts');
  try {
    if (statSync(legacyDbPackage).isFile()) dataSources.push(legacyDbPackage);
  } catch {
    // nothing to add
  }
  return dataSources;
}

// --- Check 1: migrationsTableName uniqueness across every data-source.ts ---
const tableNameOwners = new Map(); // tableName -> [relative data-source.ts paths]
for (const dsPath of findDataSourceFiles()) {
  const content = readFileSync(dsPath, 'utf8');
  const match = content.match(/migrationsTableName:\s*['"]([^'"]+)['"]/);
  const rel = relative(ROOT_DIR, dsPath);
  if (!match) {
    errors.push(`${rel}: no migrationsTableName set (falls back to TypeORM's default 'migrations' table - collision risk with any other service using the default)`);
    continue;
  }
  const tableName = match[1];
  const owners = tableNameOwners.get(tableName) ?? [];
  owners.push(rel);
  tableNameOwners.set(tableName, owners);
}
for (const [tableName, owners] of tableNameOwners) {
  if (owners.length > 1) {
    errors.push(`migrationsTableName '${tableName}' is shared by ${owners.length} services: ${owners.join(', ')} - migrations will silently collide/skip under this name`);
  }
}

// --- Check 2: per-migration-file name/filename/class consistency + duplicate timestamps ---
const MIGRATION_FILE_RE = /^(\d+)-([A-Za-z0-9]+)\.ts$/;

function validateMigrationsDir(migrationsDir, ownerLabel) {
  const files = findFiles(migrationsDir, (name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'));
  const seenTimestamps = new Map(); // timestamp -> filename

  for (const filePath of files) {
    const filename = filePath.split(/[\\/]/).pop();
    const rel = relative(ROOT_DIR, filePath);
    const m = filename.match(MIGRATION_FILE_RE);
    if (!m) {
      errors.push(`${rel}: filename does not match the required <timestamp>-<Name>.ts convention`);
      continue;
    }
    const [, timestamp, baseName] = m;

    const priorFile = seenTimestamps.get(timestamp);
    if (priorFile) {
      errors.push(`${ownerLabel}: duplicate migration timestamp ${timestamp} in both ${priorFile} and ${filename} - TypeORM orders/tracks migrations by this value`);
    } else {
      seenTimestamps.set(timestamp, filename);
    }

    const content = readFileSync(filePath, 'utf8');
    const expectedIdentifier = `${baseName}${timestamp}`;

    const classMatch = content.match(/export class (\w+)\s+implements\s+MigrationInterface/);
    if (!classMatch) {
      errors.push(`${rel}: no exported class implementing MigrationInterface found`);
      continue;
    }
    if (classMatch[1] !== expectedIdentifier) {
      errors.push(`${rel}: exported class '${classMatch[1]}' does not match the filename-derived identifier '${expectedIdentifier}'`);
    }

    const nameFieldMatch = content.match(/name\s*=\s*['"]([^'"]+)['"]/);
    if (!nameFieldMatch) {
      errors.push(`${rel}: migration class has no 'name' field - TypeORM will fall back to the class name, which is fragile under minification/renaming`);
    } else if (nameFieldMatch[1] !== expectedIdentifier) {
      errors.push(`${rel}: name field '${nameFieldMatch[1]}' does not match the filename-derived identifier '${expectedIdentifier}' - TypeORM tracks applied state by this field, so a mismatch can cause the migration to be reapplied or never recognized as applied`);
    }
  }
}

const backendRoot = join(ROOT_DIR, 'apps', 'backend');
for (const svc of readdirSync(backendRoot)) {
  const migrationsDir = join(backendRoot, svc, 'src', 'migrations');
  try {
    if (statSync(migrationsDir).isDirectory()) {
      validateMigrationsDir(migrationsDir, `apps/backend/${svc}`);
    }
  } catch {
    // service has no migrations directory (e.g. gateway) - not an error
  }
}

const legacyMigrationsDir = join(ROOT_DIR, 'packages', 'database', 'src', 'migrations');
try {
  if (statSync(legacyMigrationsDir).isDirectory()) {
    validateMigrationsDir(legacyMigrationsDir, 'packages/database (legacy, excluded from migrate:all - see packages/database/README.md)');
  }
} catch {
  // nothing to validate
}

if (errors.length > 0) {
  console.error('');
  console.error('=================================================================');
  console.error(`  MIGRATION VALIDATION FAILED (${errors.length} issue${errors.length === 1 ? '' : 's'})`);
  console.error('=================================================================');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  console.error('');
  process.exit(1);
}

console.log(`[validate-migrations] OK - ${tableNameOwners.size} distinct migrationsTableName(s), all migration files well-formed.`);
