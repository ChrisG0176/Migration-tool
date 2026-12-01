# Woodpecker deployment report

## Current state

The dedicated Compose project is `prowintech-woodpecker`, using Woodpecker server and agent `v3.21.0`. The UI is bound to `127.0.0.1:8000`; gRPC is internal to the dedicated Docker network. Persistent server and agent volumes are named `prowintech-woodpecker-*`.

The Compose definition has been audited and is designed to validate only when real OAuth, administrator, host, and agent-secret settings are supplied. No `.env` was present during this audit, so the instance was not started and is not reported as operational.

## Verification snapshot — 2026-12-01

- Docker Engine: `29.9.3` (Docker Desktop Linux engine).
- Docker Compose: `v5.7.0`.
- Pinned server image pull: passed, digest `sha256:54000bd06b022dcac0b8fd987072c43766ed10b7643cf25ad9ff70af51196f08`.
- Pinned agent image pull: passed, digest `sha256:9cf65859a977c20b44f27d4a1d69a5d1fcb2dfae21d2f6a08711f2b3cfac4e72`.
- Compose topology validation with process-only placeholders: passed.
- Real Compose validation/startup: blocked because `infrastructure/woodpecker/.env` is intentionally absent and no OAuth, administrator, or agent secret values were supplied.
- Woodpecker containers, agent registration, repository activation, webhook delivery, test pipeline, HTTPS proxy, and backup/restore: not claimed and not verified.

The process-only validation values were never written to disk and are not credentials. The application Compose project and its volumes were not modified.

## Completed

- Dedicated server, Linux Docker agent, network, named volumes, restart policies, health check, and management scripts.
- localhost-only UI and no public gRPC mapping.
- Backup and confirmation-gated restore scripts scoped to the three Woodpecker volumes.
- Native validation, security, release, Windows, and deployment pipeline files.

## Blocked/unverified

- GitHub OAuth credentials and callback hostname.
- Server/agent startup and registration.
- GitHub repository activation and webhook delivery.
- Successful test pipeline.
- Backup/restore execution against a live Woodpecker database.

The Docker socket is mounted only into the Linux agent because Docker-backed steps require it. This agent must remain isolated from production credentials and untrusted repositories.
