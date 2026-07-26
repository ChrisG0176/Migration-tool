# Deployment Guide — ProWinTech Migration Suite

## Prerequisites

- Docker 24+ with Docker Compose V2
- A domain with wildcard DNS (or separate DNS entries for each component)
- 4 vCPU / 16 GB RAM minimum for production
- PostgreSQL 16 and Redis 7 (can be external managed services)

## 1. Prepare environment file

```bash
cp .env.example .env.production
```

Edit `.env.production` and set every `CHANGE_ME_*` value. Critical values:

| Variable | Required | Notes |
|---|---|---|
| `PWT_MS_INTERNAL_AUTH_SECRET` | Yes | `openssl rand -hex 32` |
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

Keycloak imports the realm automatically via the `--import-realm` flag when the container starts. The realm-export at `infrastructure/keycloak/realm-export.json` includes protocol mappers and seed users.

Verify and print a test token:
```bash
bash scripts/keycloak-bootstrap.sh
```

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

Route external HTTPS to the gateway:

```nginx
server {
    listen 443 ssl;
    server_name api.acme.com;

    location / {
        proxy_pass http://gateway:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Frontend (Next.js container) on port 3000:
```nginx
server {
    listen 443 ssl;
    server_name app.acme.com;
    location / { proxy_pass http://web:3000; }
}
```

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