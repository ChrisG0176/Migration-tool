# ProWinTech Woodpecker instance

This is a separate Woodpecker CI/CD control plane for `ChrisG0176/Migration-tool`. It is intentionally isolated from the application Compose projects, PostgreSQL, Redis, MinIO, and Keycloak services.

## Architecture

- `woodpecker-server:v3.21.0`: GitHub forge integration, UI, webhook receiver, scheduler, and SQLite database.
- `woodpecker-agent:v3.21.0`: one Linux Docker agent with configurable concurrency.
- `prowintech-woodpecker`: dedicated Docker bridge network.
- Named volumes `prowintech-woodpecker-*`: persistent server data/configuration and agent configuration.
- The UI binds only to `127.0.0.1:8000`; gRPC remains internal on `woodpecker-server:9000`.

The agent mounts the Docker socket because the Docker backend starts isolated step containers. This is a privileged security boundary: use a dedicated CI host or isolated Docker daemon, never expose production credentials to ordinary builds, and never register untrusted repositories on this agent.

## Installation

1. Copy `.env.example` to `.env`.
2. Generate a secret without printing it:

   ```powershell
   $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
   (Get-Content .env) -replace '^WOODPECKER_AGENT_SECRET=.*$', "WOODPECKER_AGENT_SECRET=$secret" | Set-Content .env
   Remove-Variable secret
   ```

3. Register a GitHub OAuth application. Set its callback to `https://YOUR-WOODPECKER-DOMAIN/authorize`; for local-only testing use `http://localhost:8000/authorize` if GitHub accepts the local callback for the application.
4. Set the client ID, client secret, administrator login, and `WOODPECKER_HOST` in `.env`.
5. Run `scripts/validate.ps1`, then `scripts/start.ps1`.

The initial deployment is deliberately not operational until OAuth credentials, a valid administrator, and a reachable host/callback are supplied. `scripts/validate.ps1` can render the Compose model without credentials; `scripts/start.ps1` remains fail-closed and refuses to start until real values are present. It generates only a missing agent secret locally, never OAuth credentials.

## Operations

Use the scripts in this directory. Each script passes `--project-name prowintech-woodpecker` and the dedicated Compose file, so it cannot target the application Compose project by accident.

```powershell
.\scripts\status.ps1
.\scripts\logs.ps1 -Service woodpecker-server
.\scripts\restart.ps1
.\scripts\update.ps1 -Pull
.\scripts\stop.ps1
```

The web interface is `http://localhost:8000` after startup. The server health endpoint is `http://localhost:8000/api/healthz`. Verify the server logs, agent registration, and a repository test pipeline before calling the instance operational.

## GitHub integration and repository activation

Create a GitHub OAuth App under the owning account/organization, set the callback URL, and grant only the repository scope required by the selected Woodpecker release. Keep registration closed with `WOODPECKER_OPEN=false`; activate only `ChrisG0176/Migration-tool` from the authenticated Woodpecker UI. Do not assume OAuth credentials exist.

## Pipelines

The canonical pipeline files are under the repository `.woodpecker/` directory. Validation is automatic for push and pull-request events. Security, release, Windows, and deployment workflows are restricted by event/agent requirements and are documented in `docs/devops/WOODPECKER_RELEASE_PROCESS.md`. Production is a separate `deployment` event workflow targeting `production`/`migration`, and requires the `deployment=production` agent label, protected secrets, and independent approval controls; no normal build or staging run deploys production.

## Production deployment agent

The initial Compose project provisions only the general Linux Docker agent. Do not add production secrets to that agent. Provision a separate restricted agent on an isolated host or Docker daemon with the Woodpecker label `deployment=production`, allow only the production deployment workflow to target it, and keep registry/build credentials and production SSH material separated. Verify the agent label and access boundary before enabling the protected production deployment event.

## Backup and recovery

Run `scripts/backup.ps1 -Destination <folder>`. The script archives the server data and configuration volumes without stopping the instance and writes a SHA-256 manifest. The SQLite database in the server-data volume contains users and repository activation state and is the most important backup. Restore only into a stopped dedicated project and verify ownership/permissions before restart.

To restore the newest archive for each dedicated volume, stop the project first and require the explicit confirmation switch:

```powershell
.\scripts\restore.ps1 -Source <folder> -ConfirmRestore
```

Restore first verifies the newest manifest, requires every listed archive, and rejects checksum mismatches before stopping the project. It is limited to the three named `prowintech-woodpecker-*` volumes and never removes unrelated containers or volumes.

## TLS and remote access

Keep the UI on localhost unless a TLS reverse proxy is placed in front of it. If exposed beyond localhost, use HTTPS, set `WOODPECKER_HOST` to the HTTPS URL, restrict the proxy to administrators, and use a separately secured remote-agent design. Never publish the gRPC port directly.

## Troubleshooting

- Compose refuses to render: check every required `.env` value and run `scripts/validate.ps1`.
- OAuth callback mismatch: compare the provider callback exactly with `WOODPECKER_HOST/authorize`.
- Agent not registered: check the shared secret, server logs, and `woodpecker-server:9000` connectivity.
- Pipeline cannot start: check agent labels, Docker daemon access, and the agent logs.
- Lost configuration: restore both the server-data and server-config backups; do not restore into the application volumes.
