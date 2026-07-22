# ProWinTech Migration Suite Desktop App

The desktop app wraps the ProWinTech Migration Suite web frontend using [Tauri](https://tauri.app/), providing a native experience on Windows, macOS, and Linux with access to local system features (network scanning, credential storage, etc.).

## Prerequisites

- [Rust](https://rustup.rs/) (stable toolchain)
- Node.js >= 20
- Platform build tools:
  - **Windows**: Microsoft C++ Build Tools or Visual Studio
  - **macOS**: Xcode Command Line Tools
  - **Linux**: `build-essential`, `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`

## Setup

Install Rust:

```sh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

Install Tauri CLI:

```sh
npm install -g @tauri-apps/cli
```

Install dependencies from the monorepo root:

```sh
npm install
```

## Development

```sh
# Start the Next.js dev server first
npm run dev --workspace=apps/frontend/web

# In a second terminal, start the Tauri dev build
npm run dev --workspace=apps/desktop
```

## Build

```sh
# Build everything
npm run build --workspace=apps/desktop

# Installers are output to apps/desktop/src-tauri/target/release/bundle/
```

## Status

> **Note:** Rust is not currently installed in this development environment. This directory contains the configuration scaffold only. Install Rust (via rustup) to enable native builds.

The `src-tauri/` directory will be initialized when `tauri init` is run after Rust is available:

```sh
cd apps/desktop
npx tauri init
```

Recommended Tauri v2 configuration (to add to `src-tauri/tauri.conf.json` after init):

- `build.devUrl`: `http://localhost:3000`
- `build.frontendDist`: `../../frontend/web/.next`
- `productName`: `ProWinTech Migration Suite`
- `identifier`: `com.prowintech.pwt-migration`
- `windows[0].title`: `ProWinTech Migration Suite`
- `windows[0].width`: `1440`
- `windows[0].height`: `900`
