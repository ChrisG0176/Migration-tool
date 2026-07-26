# Desktop App — ProWinTech Migration Suite

## Status: Build succeeds and produces real installers; login is not yet functional

The `apps/desktop/` directory contains a Tauri v2 desktop wrapper. As of this writing:

- The full documented build (`npm run build:tauri --workspace=apps/frontend/web` then
  `npm run build --workspace=apps/desktop`) succeeds end-to-end and produces real,
  verified `.msi` and NSIS `.exe` installers. Three real build defects were found and fixed to
  get here (see commits `8cbeb7c`, `f37181e`): four dynamic auth API routes incompatible with
  static export, next-intl never enabling static rendering (`setRequestLocale`), and
  `tauri.conf.json`'s `beforeBuildCommand` using an `npm --workspace` invocation that fails
  from Tauri's own working directory.
- **Login does not work in the built desktop app.** The four excluded auth routes
  (`/api/auth/token`, `/refresh`, `/logout`, `/session`) have no server to run against at
  runtime inside a static bundle. Desktop authentication needs its own native flow (e.g. PKCE
  with a deep-link redirect, or the credential-vault approach in "Planned" below) - this is
  real, separate work, not yet started.
- On at least one development machine, a **fully clean** rebuild (Rust `target/` directory
  wiped entirely) has twice been blocked by a local Windows application-control policy the
  first time it compiles a given crate's build-script binary (reproduced on two different
  crates across two clean attempts - not tied to any specific dependency, not a repository
  defect). An incremental rebuild - i.e. anything short of wiping `target/` completely -
  is unaffected and is what produced the installers referenced above. This has not been
  confirmed either way against the actual `windows-latest` GitHub Actions runner the CI job
  uses, which starts every run from a clean environment; if CI's own Rust cache
  (`swatinem/rust-cache`, already configured) persists `target/` between runs the way it's
  intended to, this would only matter on the very first run after a cache eviction.

## Prerequisites

- **Rust stable** — `winget install Rustlang.Rustup`
- **MSVC Build Tools** — `winget install Microsoft.VisualStudio.2022.BuildTools`
- **Node.js ≥ 20**

## Development

Start the Next.js dev server first, then launch Tauri in a second terminal:

```sh
# Terminal 1
npm run dev --workspace=apps/frontend/web

# Terminal 2
npm run dev --workspace=apps/desktop
```

The Tauri window connects to `http://localhost:3000` in dev mode — no static export required.

## Production Build

```sh
# Builds frontend as static export, then produces Windows installers
npm run build:tauri --workspace=apps/frontend/web
npm run build --workspace=apps/desktop
```

Installer output:
- `apps/desktop/src-tauri/target/release/bundle/msi/*.msi` — Windows MSI
- `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe` — Windows NSIS EXE

## Architecture

```
apps/desktop/
├── package.json                    # @pwt-ms/desktop — scripts: dev, build, tauri:build
└── src-tauri/
    ├── Cargo.toml                  # Rust crate: pwt-migration-desktop (Tauri 2.11.3)
    ├── build.rs                    # Tauri build script
    ├── tauri.conf.json             # Window config, identifier, bundle icons
    ├── capabilities/
    │   └── default.json            # Tauri v2 permissions (core:default, opener:default)
    ├── icons/                      # All platform icons (generated via tauri icon)
    └── src/
        ├── main.rs                 # Entry point — calls lib::run()
        └── lib.rs                  # Tauri builder with opener plugin
```

## TAURI_BUILD environment variable

`apps/frontend/web/next.config.ts` switches output mode based on `TAURI_BUILD`:
- `TAURI_BUILD=1` → `output: 'export'` (static HTML, required by Tauri)
- unset → `output: 'standalone'` (Docker/server deployment, unchanged)

The `build:tauri` script in `apps/frontend/web/package.json` now runs
`scripts/build-tauri.mjs` instead of calling `next build` directly. That script temporarily
renames the four auth API route files (`token`, `refresh`, `logout`, `session`) out of Next's
file-system router for the duration of the build - they're inherently dynamic (read cookies,
call Keycloak server-side) and cannot be statically exported - then always restores them
afterward, success or failure. The Docker/standalone build (`TAURI_BUILD` unset) never runs
this script and never has its routes touched.

## CI

The `desktop` job in `.github/workflows/ci.yml` runs on `windows-latest` after lint + unit tests pass:
1. Installs Rust via `dtolnay/rust-toolchain@stable`
2. Caches Cargo via `swatinem/rust-cache`
3. Builds frontend with `TAURI_BUILD=1`
4. Runs `tauri build`
5. Uploads `.msi` and `.exe` as artifacts (main branch only, 7-day retention)

The standard Linux `build` job uses `--filter=!@pwt-ms/desktop` to skip the desktop (Tauri cannot run on Ubuntu runners).

## Planned desktop-only features (future sprint)

- Local credential vault (Tauri stronghold plugin)
- System network adapter enumeration (Rust native)
- Background SNMP/WMI scanner (long-running native thread)
- Offline mode with SQLite local cache
- Native notifications for migration status changes
