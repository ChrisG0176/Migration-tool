# Windows build agent guide

Windows desktop and migration-agent pipelines require a separate Windows amd64 Woodpecker agent with Node.js 20+, npm, Rust, Tauri prerequisites, Windows installer tooling, and a clean artifact workspace. It must not mount the production Docker socket or receive production deployment secrets.

Signing certificates belong in protected Woodpecker secrets or an approved signing service. The agent should publish checksums and build metadata with each artifact, retain only the configured release artifacts, and be restricted to the repository and events that require Windows builds. A Windows agent and signing service were not available during this audit, so installer creation remains unverified.
