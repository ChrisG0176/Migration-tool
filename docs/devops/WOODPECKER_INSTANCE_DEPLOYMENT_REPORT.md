# Woodpecker instance deployment report

Date: 2026-11-30

## Result

The repository now contains a dedicated, isolated Woodpecker Compose project named `prowintech-woodpecker`. It does not replace or modify the application Compose files and does not expose application databases or caches to the Woodpecker server.

## Pinning evidence

Both server and agent are pinned to `v3.21.0`, the stable release identified from the official Woodpecker release page on 2026-11-30. The official Docker Compose guidance confirms the server/agent pairing, SQLite persistence, server port `8000`, internal agent gRPC port `9000`, and shared `WOODPECKER_AGENT_SECRET`.

## Implemented

- Dedicated Compose file, named volumes, network, localhost-only UI binding, restart policies, and agent Docker backend.
- `.env.example` and runtime-data ignore rules.
- Operational scripts for validation, lifecycle, logs, status, and backup.
- Native Woodpecker pipeline configuration under `.woodpecker/`.
- Architecture, installation, operations, security, release, deployment, and verification documentation.

## Not claimed

The instance is not reported as operational. No real OAuth credentials, public hostname, GitHub webhook, agent registration, image pull, container health check, or test pipeline execution was fabricated. Those require host credentials and an available Docker daemon/runner.

## Activation gate

After credentials are supplied, run `scripts/validate.ps1`, pull the pinned images, start the dedicated project, verify logs and agent registration, activate only `ChrisG0176/Migration-tool`, and execute a test validation pipeline. Keep production secrets absent until the protected deployment path and approval control are independently verified.
