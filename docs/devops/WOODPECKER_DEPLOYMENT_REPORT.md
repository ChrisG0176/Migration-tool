# Woodpecker deployment report

## Current state

The dedicated Compose project is `prowintech-woodpecker`, using Woodpecker server and agent `v3.21.0`. The UI is bound to `127.0.0.1:8000`; gRPC is internal to the dedicated Docker network. Persistent server and agent volumes are named `prowintech-woodpecker-*`.

The Compose definition has been audited and is designed to validate only when real OAuth, administrator, host, and agent-secret settings are supplied. No `.env` was present during this audit, so the instance was not started and is not reported as operational.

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
