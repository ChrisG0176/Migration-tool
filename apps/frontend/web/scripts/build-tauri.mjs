#!/usr/bin/env node
// Tauri's desktop build uses `output: 'export'` (static HTML only - no
// Node server ships inside the bundled app), but these four routes read
// request cookies and call refreshTokensFromCookie()/etc. server-side -
// inherently dynamic, per-request logic that `next build` cannot
// statically export (confirmed live: the build fails with "export const
// dynamic = force-static/revalidate not configured on route ..." the
// moment it reaches the first of them). Next.js requires `dynamic` to be a
// literal string, not a value computed from an env var, so a
// TAURI_BUILD-conditional `export const dynamic` in the route files
// themselves isn't possible (confirmed: Next rejects it at build time with
// "Unsupported node type ConditionalExpression").
//
// This script temporarily renames those four route files out of Next's
// file-system router (App Router only recognizes the literal name
// `route.ts`) for the duration of `next build`, then always restores them
// afterward - the real, Docker-deployed standalone build never runs this
// script and never sees the routes touched.
//
// This unblocks producing an installable desktop bundle; it does not make
// desktop login functional. The desktop app has no server to run these
// routes against at runtime either way - it needs its own native auth flow
// (see docs/DESKTOP.md), which is a separate, larger piece of work.
import { spawn } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_AUTH_DIR = join(__dirname, '..', 'src', 'app', 'api', 'auth');
const EXCLUDED_ROUTES = ['token', 'refresh', 'logout', 'session'].map((name) =>
  join(API_AUTH_DIR, name, 'route.ts'),
);
const SUFFIX = '.tauri-excluded';

function excludeRoutes() {
  for (const path of EXCLUDED_ROUTES) {
    if (existsSync(path)) renameSync(path, path + SUFFIX);
  }
}

function restoreRoutes() {
  for (const path of EXCLUDED_ROUTES) {
    if (existsSync(path + SUFFIX)) renameSync(path + SUFFIX, path);
  }
}

excludeRoutes();

const child = spawn('next', ['build'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, TAURI_BUILD: '1' },
});

child.on('exit', (code) => {
  restoreRoutes();
  process.exit(code ?? 1);
});

child.on('error', (err) => {
  restoreRoutes();
  console.error(err);
  process.exit(1);
});
