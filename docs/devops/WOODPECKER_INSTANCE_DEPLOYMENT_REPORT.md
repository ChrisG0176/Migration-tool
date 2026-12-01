# Woodpecker instance deployment report

Date: 2026-12-01 (runtime re-audit)

## Result

The repository now contains a dedicated, isolated Woodpecker Compose project named `prowintech-woodpecker`. It does not replace or modify the application Compose files and does not expose application databases or caches to the Woodpecker server.

## Pinning evidence

Both server and agent are pinned to `v3.21.0`, the stable release identified from the official Woodpecker release page on 2026-11-30. The official Docker Compose guidance confirms the server/agent pairing, SQLite persistence, server port `8000`, internal agent gRPC port `9000`, and shared `WOODPECKER_AGENT_SECRET`.

## Implemented

- Dedicated Compose file, named volumes, network, localhost-only UI binding, restart policies, and agent Docker backend.
- `.env.example` and runtime-data ignore rules.
- Operational scripts for validation, lifecycle, logs, status, backup, and explicitly confirmed restore.
- Native Woodpecker pipeline configuration under `.woodpecker/`.
- Architecture, installation, operations, security, release, deployment, and verification documentation.
- Server health check on `/api/healthz`; the agent starts only after the server reports healthy.

## Verification performed

- Docker Engine: `29.9.3`, Docker Desktop server available.
- Docker Compose: `v5.7.0`.
- Compose interpolation/configuration: valid with process-local validation placeholders; no credentials were written or displayed.
- Pinned manifests: `woodpeckerci/woodpecker-server:v3.21.0` and `woodpeckerci/woodpecker-agent:v3.21.0` are available from the registry.
- Runtime `.env`: absent, so no Woodpecker containers were started.
- Existing application infrastructure observed separately: PostgreSQL 16, Redis 7, and Keycloak 24 containers are healthy; no Woodpecker objects were created or modified.
- Git worktree: clean and synchronized with `origin/main`; no application Compose files or application volumes were modified.

## Not claimed

The instance is not reported as operational. No real OAuth credentials, public hostname, GitHub webhook, agent registration, image pull, runtime health check, repository activation, backup/restore drill, or test pipeline execution was fabricated. Those require the real `.env` values and GitHub-side configuration.

## Activation gate

After credentials are supplied, run `scripts/validate.ps1`, pull the pinned images, start the dedicated project, verify logs and agent registration, activate only `ChrisG0176/Migration-tool`, execute a test validation pipeline, and run the backup/restore drill. Keep production secrets absent until the protected deployment path and approval control are independently verified.
