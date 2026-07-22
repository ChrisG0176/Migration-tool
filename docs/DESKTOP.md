# Desktop App — ProWinTech Migration Suite

## Status: Fully Wired — Tauri v2 + Rust

The `apps/desktop/` directory contains the complete Tauri v2 desktop wrapper. Rust crate compiles successfully (`cargo check` passes) and the CI desktop job is configured on `windows-latest`.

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

The `build:tauri` script in `apps/frontend/web/package.json` sets this automatically.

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
