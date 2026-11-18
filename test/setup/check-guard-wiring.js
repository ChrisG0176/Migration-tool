#!/usr/bin/env node
/**
 * CI check (ADR-009 §5, M0-08): the real-host guard must stay wired into the Jest config of every
 * package whose tests could reach WinRM/SSH. Fails if a config drops `no-real-hosts.ts` from
 * `setupFilesAfterEnv` or if the path no longer resolves to the guard file.
 *
 * Usage: node test/setup/check-guard-wiring.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const guardFile = path.join(repoRoot, 'test', 'setup', 'no-real-hosts.ts');

const GUARDED_PACKAGES = [
  'packages/discovery-adapters',
  'apps/backend/migration-center',
  'apps/backend/hyperv-migration',
  'apps/backend/standalone-migration',
  'apps/backend/validation',
];

let failed = false;
for (const rel of GUARDED_PACKAGES) {
  const pkgDir = path.join(repoRoot, rel);
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const setup = (pkg.jest && pkg.jest.setupFilesAfterEnv) || [];
  const resolved = setup.map((p) => path.resolve(pkgDir, p.replace('<rootDir>', '.')));
  if (!resolved.includes(guardFile)) {
    console.error(`FAIL ${rel}: jest.setupFilesAfterEnv does not include test/setup/no-real-hosts.ts (found: ${JSON.stringify(setup)})`);
    failed = true;
  } else {
    console.log(`ok   ${rel}`);
  }
}
if (!fs.existsSync(guardFile)) {
  console.error(`FAIL guard file missing: ${guardFile}`);
  failed = true;
}
process.exit(failed ? 1 : 0);
