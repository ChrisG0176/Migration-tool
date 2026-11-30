# Deployment Guide — ProWinTech Migration Suite

## Prerequisites

- Docker 24+ with Docker Compose V2
- A domain with wildcard DNS (or separate DNS entries for each component)
- 4 vCPU / 16 GB RAM minimum for production
- PostgreSQL 16 and Redis 7 (can be external managed services)

## Bootstrap Deployment (first-time production setup)

This section walks through going from a freshly generated environment file to a verified,
running production deployment for the first time. It assumes you're deploying with the
domain layout `migration.<domain>` (web), `api.<domain>` (gateway), `auth.<domain>`
(Keycloak), and `grafana.<domain>` (Grafana) - substitute your own throughout.

### 1. First deployment

1. Generate (or receive from whoever bootstrapped it) a `.env.production.bootstrap` file
   containing real, unique, cryptographically random values for every secret listed in
   `.env.example`, plus your real public URLs. Never hand-write these values yourself and
   never commit this file - it's covered by `.gitignore`'s `.env.*` pattern.
2. Replace the placeholder AI key (`PWT_MS_AI_API_KEY=CHANGE_ME_REAL_API_KEY` or similar) with
   a real key from your AI provider before first deploy - the four AI-backed services
   (`ai-runbook`, `troubleshoot`, `risk-analysis`, `planning`) will not work without it.
3. Confirm your production domain is registered in the Keycloak realm export
   (`infrastructure/keycloak/realm-export.json`) - the `pwt-migration-web` client's
   `redirectUris`, `webOrigins`, and `attributes."post.logout.redirect.uris"` must all include
   your real web origin, or login/logout will fail with a Keycloak-side rejection (not an
   application bug - this is Keycloak correctly enforcing its own allow-list).
4. Bring up the stack:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production.bootstrap up -d
   ```
5. Run migrations (see §3 below) before anyone tries to log in - Keycloak itself imports its
   realm automatically on first start via `--import-realm`, but the application's own database
   schema does not exist until migrations run.

### 2. First Keycloak login

1. Go to `https://auth.<domain>/admin/` and sign in with `PWT_MS_KEYCLOAK_ADMIN_USER`
   (`admin` by default) and the generated `PWT_MS_KEYCLOAK_ADMIN_PASSWORD` from your bootstrap
   file.
2. This bootstrap admin account has full realm-admin power across every realm on this
   Keycloak instance, not just `pwt-migration` - treat it as highly privileged and do not
   reuse it as a day-to-day account.
3. The `pwt-migration` realm starts with **no application users** - the realm export
   deliberately contains none. Create the first application admin (random one-time password,
   printed once, must be changed at first login):
   ```bash
   KC_URL=https://auth.<domain> KC_ADMIN_PASSWORD='<PWT_MS_KEYCLOAK_ADMIN_PASSWORD>' \
     bash scripts/keycloak-prod-users.sh create-user you@your-company.com admin
   ```
   Roles are `admin`, `engineer` and `viewer`.
4. **Deployments created before seed users were removed from the realm export still contain
   them**, with the passwords published in `README.md` (`--import-realm` never modifies a realm
   that already exists). Check and remove them - after creating your own admin:
   ```bash
   KC_URL=https://auth.<domain> KC_ADMIN_PASSWORD='...' bash scripts/keycloak-prod-users.sh check
   KC_URL=https://auth.<domain> KC_ADMIN_PASSWORD='...' bash scripts/keycloak-prod-users.sh remove-seed-users
   ```
   `check` exits non-zero while any seed user exists, so it can also run as a post-deploy gate.

### 3. Change the Keycloak admin password

Do this immediately after confirming the bootstrap password works, before exposing the
instance to anyone else:
1. In the Keycloak admin console: **Users → admin → Credentials → Reset password**.
2. Set a new password *not* derived from or related to the bootstrap value, store it in your
   real secret manager, and update `PWT_MS_KEYCLOAK_ADMIN_PASSWORD` in whatever `.env.production`
   file you keep for future `docker compose` invocations that reference it (the running
   container itself only reads this variable at Keycloak's own first-run bootstrap - changing
   it afterward doesn't require a restart, but keeping your records in sync avoids confusion
   later).

### 4. Change the Grafana admin password

1. Go to `https://grafana.<domain>` and sign in with `GF_SECURITY_ADMIN_USER` (`admin` by
   default) and the generated `PWT_MS_GRAFANA_PASSWORD`.
2. **Administration → Users → admin → Change password.**
3. Update your secret manager accordingly. This credential only gates dashboard access - it
   has no dependency on or effect on the application itself.

### 5. Replace the AI API key

If you deployed with a placeholder value (or need to rotate a real one later):
1. Update `PWT_MS_AI_API_KEY` in your `.env.production` file with the new key.
2. Recreate only the four services that consume it:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --no-deps ai-runbook troubleshoot risk-analysis planning
   ```
3. Revoke the old key with your AI provider only after confirming the new one works (see
   verification below) - revoking first would cause an outage for those four services'
   AI-backed features until the new key is deployed.

### 6. Rotate DB and Redis passwords

These require a coordinated change, not just an env var update, because the password must
match on both sides (the database/cache itself, and every service connecting to it)
simultaneously:
1. Pick a maintenance window - a live rotation without one risks every DB/Redis-backed
   service failing to reconnect for however long the two sides are out of sync.
2. **Postgres**: `ALTER USER "pwt-migration" WITH PASSWORD '<new-password>';` against the
   running `postgres` container, then update `PWT_MS_DB_PASS` in `.env.production` and
   redeploy every DB-backed service (`docker compose -f docker-compose.prod.yml up -d` with no
   `--no-deps` filter recreates all of them).
3. **Redis**: update the password via `redis-cli` (`CONFIG SET requirepass '<new-password>'`,
   then `CONFIG REWRITE` if you want it to survive a Redis restart on its own, since Redis's
   own config file is the source of truth after that point - not the env var), then update
   `PWT_MS_REDIS_PASSWORD`/`PWT_MS_REDIS_URL` in `.env.production` and redeploy.
4. Verify every service reconnects (§8/§9 below) before considering the rotation complete.

### 7. Enable HTTPS

This repository's `docker-compose.prod.yml` does not terminate TLS itself - see §7
"Reverse proxy" below for the nginx/Caddy configuration that must sit in front of `gateway`
and `web`. Confirm before going live:
1. A real certificate (Let's Encrypt via your proxy's ACME support, or a certificate from your
   own CA) is installed for all four hostnames (`migration`, `api`, `auth`, `grafana`).
2. `curl -I https://migration.<domain>/` returns a valid TLS handshake (no `-k`/`--insecure`
   needed) and the security headers documented in §6 below.
3. The session cookies are `Secure`-flagged (confirmed in this repository's own code) and will
   silently fail to be stored by any real browser without this step - this is not optional.

### 8. Verify login

Confirm the full authentication chain end-to-end through the real public URL (not `curl
localhost`):
1. Open `https://migration.<domain>/` in a real browser (or an incognito window, to avoid
   stale cookies) - it should redirect to `https://auth.<domain>/realms/pwt-migration/...`.
2. Log in with a real (non-bootstrap-admin) user.
3. Confirm you land back on the dashboard, authenticated.
4. Confirm logout (top-right menu) returns you to a logged-out state and a second visit to the
   dashboard redirects to login again.

### 9. Verify health endpoints

```bash
curl https://api.<domain>/health       # liveness - memory/disk only
curl https://api.<domain>/readiness    # readiness - database + Redis connectivity
curl https://api.<domain>/metrics      # Prometheus exposition format
```
`/health` and `/metrics` should return `200` immediately. `/readiness` requires a valid
Authorization header when reached through the gateway (by design) - a `401` there without one
is expected, not a failure.

### 10. Verify backups

Confirm the backup commands in §9 "Backup" below actually produce non-empty, restorable
output against this specific deployment - a backup script that runs without error but backs
up an empty or wrong database provides no real protection:
```bash
pg_dump -U pwt-migration pwt-migration | gzip > /tmp/verify-backup.sql.gz
gunzip -c /tmp/verify-backup.sql.gz | grep -c "^INSERT INTO\|^COPY"   # should be > 0 once real data exists
```
Confirm this runs on whatever actual schedule (cron, a managed backup service, etc.) you intend
to rely on in production - a command that works when run by hand is not the same as a
verified, scheduled backup.

### 11. Secret manager integration

`.env.production.bootstrap` (or whatever you rename it to for ongoing use) is a bootstrap
artifact, not a permanent credential store. Once the deployment is confirmed working, migrate
every secret into your real secret manager under names like the following (adapt to whatever
naming convention your provider actually requires):

| Environment variable | Secret manager name |
|---|---|
| `PWT_MS_INTERNAL_AUTH_SECRET` | `prowintech-migration-suite/production/internal-auth-secret` |
| `PWT_MS_CREDENTIAL_MASTER_KEY` | `prowintech-migration-suite/production/credential-master-key` |
| `PWT_MS_DB_PASS` | `prowintech-migration-suite/production/db-password` |
| `PWT_MS_REDIS_PASSWORD` | `prowintech-migration-suite/production/redis-password` |
| `PWT_MS_KEYCLOAK_ADMIN_PASSWORD` | `prowintech-migration-suite/production/keycloak-admin-password` |
| `PWT_MS_AI_API_KEY` | `prowintech-migration-suite/production/ai-api-key` |
| `PWT_MS_MINIO_PASSWORD` | `prowintech-migration-suite/production/minio-root-password` |
| `PWT_MS_MINIO_ACCESS_KEY` | `prowintech-migration-suite/production/minio-access-key` |
| `PWT_MS_MINIO_SECRET_KEY` | `prowintech-migration-suite/production/minio-secret-key` (same value as `minio-root-password` - see `.env.example`) |
| `PWT_MS_GRAFANA_PASSWORD` | `prowintech-migration-suite/production/grafana-admin-password` |

How the running containers actually pick these up depends entirely on your platform - e.g.
your orchestrator's native secret-injection (Docker Swarm secrets, Kubernetes `Secret`
objects), a sidecar that renders them into an env file before `docker compose up` runs, or
your secret manager's own CLI wrapping the deploy command (`aws secretsmanager ... | docker
compose ...`, `vault kv get ... | docker compose ...`, etc.). This repository's compose files
only expect the final result to be ordinary environment variables reachable via
`--env-file`/`docker compose`'s environment resolution by the time `up` runs - nothing here is
tied to a specific secret-manager product.

## 1. Prepare environment file

```bash
cp .env.example .env.production
```

Edit `.env.production` and set every `CHANGE_ME_*` value. Critical values:

| Variable | Required | Notes |
|---|---|---|
| `PWT_MS_INTERNAL_AUTH_SECRET` | Yes | `openssl rand -hex 32` |
| `PWT_MS_CREDENTIAL_MASTER_KEY` | Yes (services that store host credentials) | `openssl rand -base64 32` - must decode to exactly 32 bytes or the service refuses to start. Encrypts stored WinRM/SSH credentials (ADR-004); losing it makes them unrecoverable, so keep it in the secret manager. Rotation: set the new key with `PWT_MS_CREDENTIAL_MASTER_KEY_ID=v2` and keep the old one in `PWT_MS_CREDENTIAL_MASTER_KEYS=v1:<old key>` until re-encryption is done |
| `PWT_MS_HYPERV_RESYNC_CRON` | No (default off) | migration-center: cron expression for the scheduled Hyper-V re-discovery (repeatable Bull job on `hyperv-discovery`), e.g. `0 2 * * *`. Hosts with `connectionStatus` `auth-failed` are skipped (account lockout). Unset/empty disables it and removes a previously registered schedule on the next start |
| `PWT_MS_PHYSICAL_RESYNC_CRON` | No (default off) | migration-center: cron expression for the scheduled physical server re-discovery (repeatable Bull job on `physical-discovery`), e.g. `0 3 * * *`. Servers with `connectionStatus` `auth-failed` (account lockout) or `host-key-mismatch` (ADR-013, admin reset required) are skipped, as are legacy records without `osFamily` or credential. Unset/empty disables it and removes a previously registered schedule on the next start |
| `PWT_MS_INVENTORY_ALLOW_LOOPBACK` | No (default `false`) | migration-center: **development only**. `true` lets inventory registration and discovery target loopback addresses (127.0.0.0/8, `::1`, `localhost`). Link-local/metadata, multicast and broadcast addresses stay refused. Never enable it in production |
| `PWT_MS_DB_PASS` | Yes | Strong password. Also used as Keycloak's own DB password (see `.env.example` - Keycloak intentionally shares this app's Postgres user, schema-separated, not credential-separated; there is no independent `KC_DB_PASSWORD` to set) |
| `PWT_MS_REDIS_PASSWORD` | Yes | Strong password |
| `PWT_MS_KEYCLOAK_ADMIN_PASSWORD` | Yes | Keycloak admin |
| `PWT_MS_KEYCLOAK_PUBLIC_URL` | Yes | Browser-facing Keycloak URL, e.g. `https://auth.acme.com` |
| `PWT_MS_KEYCLOAK_INTERNAL_URL` | Yes | Docker-network URL the web container uses for its own server-side token exchange/refresh calls (cannot reach the public URL above from inside the container) - defaults to `http://keycloak:8080`, matching this compose file's own service name |
| `PWT_MS_AI_API_KEY` | Yes | Required by `ai-runbook`, `troubleshoot`, `risk-analysis`, `planning` - no default. (Not `PWT_MS_OPENAI_API_KEY`/`PWT_MS_ANTHROPIC_API_KEY` - those are unused by any service.) |
| `PWT_MS_GATEWAY_PUBLIC_URL` | Yes | e.g. `https://api.acme.com` |
| `PWT_MS_WEB_PUBLIC_URL` | Yes | The web app's own public origin, e.g. `https://app.acme.com` - must exactly match a registered `redirectUri` for the `pwt-migration-web` Keycloak client in `infrastructure/keycloak/realm-export.json`. Required for login to complete at all (the container's `HOSTNAME=0.0.0.0` makes Next.js's own request-derived origin unusable) |
| `PWT_MS_CORS_ORIGINS` | Yes | Frontend domain, e.g. `https://app.acme.com` |
| `IMAGE_TAG` | Yes | Docker image tag. CI publishes `sha-<commit>` (and `latest` on the default branch) - there is no semver tagging in this repo's CI, so use `sha-<commit>` for a pinned deploy |

## 2. Pull images (CI/CD builds and pushes)

```bash
docker login ghcr.io
docker compose -f docker-compose.prod.yml pull
```

Or build locally (`npm run build:docker` targets the *dev* `docker-compose.yml`, not this
production one - build against `docker-compose.prod.yml` explicitly):

```bash
IMAGE_TAG=local docker compose -f docker-compose.prod.yml build
```

## 3. Run database migrations

```bash
# Ensure PostgreSQL is reachable, then:
npm run migrate:all
```

Or per-service:

```bash
npm run migration:run -w @pwt-ms/discovery
```

## 4. Bootstrap Keycloak

Keycloak imports the realm automatically via the `--import-realm` flag when the container starts. The realm-export at `infrastructure/keycloak/realm-export.json` contains the realm settings, roles, clients and protocol mappers - and deliberately **no users**.

Create application users and verify no development seed users exist (see
[Bootstrap Deployment §2](#2-first-keycloak-login)):
```bash
KC_URL=https://auth.<domain> KC_ADMIN_PASSWORD='...' bash scripts/keycloak-prod-users.sh create-user you@your-company.com admin
KC_URL=https://auth.<domain> KC_ADMIN_PASSWORD='...' bash scripts/keycloak-prod-users.sh check
```

Do **not** run `scripts/keycloak-bootstrap.sh` here: it is for local development, creates
accounts with publicly known passwords, and refuses to run against a non-local host.

## 5. Start production stack

```bash
docker compose -f docker-compose.prod.yml up -d
```

## 6. Health checks

All services expose:
- `GET /health` — liveness (memory heap/RSS + disk only; does *not* check database/Redis)
- `GET /readiness` — readiness (database + Redis connectivity; returns 503 if either is down)
- `GET /metrics` — Prometheus exposition format

The Docker healthcheck for each container polls `/health` (liveness) every 30 s with a 60 s
start period. `/readiness` is not polled by the Docker healthcheck itself (Compose only
supports one check per container) - use it for external load-balancer health checks or
orchestration-level readiness gating where you need to know the service can actually reach
its dependencies, not just that the process is alive.

Check gateway:
```bash
curl https://api.acme.com/health
curl https://api.acme.com/readiness
```

## 7. Reverse proxy (nginx / Caddy)

Ready-to-use configs for all four public hostnames (web, gateway, Keycloak, Grafana) live in
the repository - use whichever proxy you've actually deployed, not both:

- **nginx**: `infrastructure/nginx/conf.d/prowintech.conf`
- **Caddy**: `infrastructure/caddy/Caddyfile`

Both proxy to the corresponding service by its Docker Compose service name
(`web:3000`, `gateway:3100`, `keycloak:8080`, `grafana:3000`) over the internal Docker
network - none of those ports need to be (or should be) published to the host directly in a
real deployment. Neither file contains a certificate or private key; see "Enable HTTPS" below
for how to obtain and wire in real ones. Both were validated with `nginx -t` /
`caddy validate` against these exact hostnames before being committed.

### DNS records

Create these before attempting to obtain a certificate or bring up the proxy - ACME
(Let's Encrypt) HTTP-01/TLS-ALPN-01 validation and any browser access both require the
hostname to already resolve to your server's public IP:

| Hostname | Type | Value |
|---|---|---|
| `migration.prowintech.de` | A (or AAAA) | your server's public IP |
| `api.prowintech.de` | A (or AAAA) | your server's public IP |
| `auth.prowintech.de` | A (or AAAA) | your server's public IP |
| `grafana.prowintech.de` | A (or AAAA) | your server's public IP |

(Use CNAME records instead if these point at a load balancer's own DNS name rather than a
bare IP - whichever your infrastructure provider requires.)

## 8. Upgrading

1. Build and push new images with the new `IMAGE_TAG`
2. Update `IMAGE_TAG` in `.env.production`
3. Run migrations: `npm run migrate:all`
4. Rolling restart: `docker compose -f docker-compose.prod.yml up -d --no-deps --scale <service>=1 <service>`

## 8b. Rollback

**Application rollback and database rollback are two different operations. Doing one does
not do the other, and doing them in the wrong order can make an incident worse.**

- **Application rollback** = redeploying an older container image (`IMAGE_TAG`). The database
  schema is left exactly as it is.
- **Database (schema) rollback** = reverting a migration (`npm run migrate:revert` or
  `scripts/rollback-database.sh`, below). The running application code is left exactly as it is.

Mixing them incorrectly:
- Rolling back the app *without* the schema: usually safe if the migration you're rolling back
  past was purely additive, but breaks the old code if the migration removed/renamed anything
  the old code still reads.
- Rolling back the schema *without* the app: breaks the *currently running* (newer) code if it
  depends on what the reverted migration added. **Do not revert the schema while the newer
  application version is still serving traffic**, unless you have already confirmed the
  currently-running code does not touch what's being reverted.

In almost every real incident the safe order is: stop or roll back the application first,
confirm nothing is still writing against the newer schema, then revert the database.

**Checking what's applied before touching anything:**
```bash
npx turbo run migration:show --filter=./apps/backend/<service>
# or, for every service:
npx turbo run migration:show --filter=./apps/backend/*
```

**Reverting the database schema** (reverts the single most recent migration per service matched
by `--filter` - this is a TypeORM limitation, not a choice made here; to go back further, run it
again). This never runs unattended - it always shows what would be reverted and requires typed
confirmation, and refuses to run at all against anything that looks like production unless you
pass `--force-production-rollback`:
```bash
bash scripts/rollback-database.sh --filter ./apps/backend/<service>
```

This is intentionally scoped to one service by default via `--filter`. Reverting every service's
last migration at once (`--filter './apps/backend/*'`) is rarely what an incident calls for -
prefer targeting only the service whose migration actually caused the problem.

CI verifies this revert/reapply cycle automatically for every service on every push to `main`/
`develop` (see the "Rollback Validation" job in `.github/workflows/ci.yml`), so the mechanism
itself is continuously tested - this section is about the *operational* decision of when to use
it, which CI cannot make for you.

## 8c. Migration observability & operational safety

Before actually touching the database, `npm run migrate:all` / `migrate:revert` now:
1. Check the target database is reachable, failing fast with one clear message instead of every
   service's `typeorm-ts-node-commonjs` process independently discovering and printing the same
   connection failure.
2. Acquire a Postgres advisory lock (a native Postgres feature - not new infrastructure) for the
   duration of the run. TypeORM has no built-in protection against two concurrent migration runs
   racing against the same database; this refuses immediately with a clear message if another
   `migrate:all`/`migrate:revert` is already in progress, rather than letting both race.

Check what's currently applied/pending at any time with `npx turbo run migration:show
--filter=./apps/backend/<service>` (or `./apps/backend/*` for every service) - this is also the
closest thing to a "dry run": TypeORM has no way to preview the SQL a pending migration.run would
execute without actually running it, but `migration:show` tells you exactly which migrations are
pending before you commit to running them.

**What is not wired up, and why - these are real gaps, not implemented:**
- **Metrics**: `packages/metrics` is pull-based (`prom-client` + an HTTP `/metrics` endpoint,
  scraped by `infrastructure/prometheus/prometheus.yml`) and only works inside a long-running
  NestJS process. Migrations run as one-shot CLI invocations outside any service's runtime, so
  there is nothing for Prometheus to scrape. Emitting a migration metric would require either a
  Pushgateway (not deployed anywhere in this repo) or the CLI briefly standing up an HTTP server
  purely to be scraped once (fragile for a process that may run for seconds). Neither was built -
  both are new infrastructure, which this work is explicitly scoped not to add unilaterally.
- **Tracing**: `packages/tracing`'s `initTelemetry()` is technically callable from a plain script
  and exports OTLP to `PWT_MS_OTEL_ENDPOINT` (default `http://otel-collector:4318`) - but no
  `otel-collector` container is defined in any `docker-compose*.yml`. Wiring migrations into it
  today would export spans to an endpoint nothing is listening on.
- **Alerting**: no Alertmanager exists anywhere in this repo. `infrastructure/loki/config.yaml`
  already points `ruler.alertmanager_url` at `http://localhost:9093`, which nothing serves, even
  for existing application-level alerts - this predates and is unrelated to migrations.
- **Log shipping**: `scripts/migrate.mjs` has written structured JSON to `logs/migrations-audit.log`
  since commit `315b025`, but no Promtail/Vector/Fluent Bit agent exists anywhere in this repo to
  ship it into Loki, so today it only ever lives on whatever host or CI runner happened to run the
  command. Loki itself is deployed; the collection agent that would feed it is not.

If/when a Pushgateway, `otel-collector`, Alertmanager, or log-shipping agent are added for the
platform generally, migration execution should be wired into them rather than getting its own
parallel setup - `logs/migrations-audit.log`'s JSON-lines format is already shaped to be ingested
by a log agent without changes.

## 9. Backup

```bash
# PostgreSQL
pg_dump -U pwt-migration pwt-migration | gzip > pwt-migration-$(date +%Y%m%d).sql.gz

# MinIO
mc mirror minio/pwt-migration-artifacts ./backups/minio/

# Keycloak realm (use `compose exec`, not `docker exec` - Compose v2 does not name
# containers after their bare service name, and `compose exec` resolves it correctly
# regardless of the actual container name)
docker compose -f docker-compose.prod.yml exec keycloak /opt/keycloak/bin/kc.sh export \
  --realm pwt-migration --dir /opt/keycloak/data/export
```

## 10. Troubleshooting

| Symptom | First check |
|---|---|
| 401 on all API calls | Check `PWT_MS_KEYCLOAK_JWKS_URI` is reachable from gateway container |
| Services fail to connect | Check `PWT_MS_DB_HOST`, `PWT_MS_REDIS_URL`, and internal network |
| Missing AI responses | Verify `PWT_MS_AI_API_KEY` is set (`ai-runbook`/`troubleshoot`/`risk-analysis`/`planning`) |
| High latency | Check Redis connection for throttler and Prometheus metrics |
| CORS errors | Ensure `PWT_MS_CORS_ORIGINS` includes the exact frontend origin |

For live debugging: `docker compose -f docker-compose.prod.yml logs -f gateway`