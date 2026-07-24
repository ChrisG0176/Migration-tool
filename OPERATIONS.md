# Operations

Day-to-day operational reference. For incident-specific procedures, see `RUNBOOK.md`. For
deployment mechanics, see `DEPLOYMENT.md`.

## Checking service status

```bash
docker compose -f docker-compose.prod.yml ps                    # container + HEALTHCHECK status
curl http://<host>:<port>/health                                 # liveness (memory/disk)
curl http://<host>:<port>/readiness                               # readiness (database/redis)
npx jest --config jest.e2e.config.js --testPathPattern=health    # all 20 services at once
```

`/health` reflects only process health (memory, disk) - a service can report `/health` ok while
unable to reach its database. Use `/readiness` to check actual traffic-serving capability. See
`docs/OBSERVABILITY.md` for the full breakdown of what each endpoint checks.

## Viewing logs

```bash
docker compose -f docker-compose.prod.yml logs -f <service>
```

Logs are structured JSON (Pino, `packages/logger`) with `correlationId`/`requestId` on every line
tied to a given HTTP request - grep by either to trace one request across log output. There is no
centralized log aggregation deployed (Loki exists but nothing ships logs into it - see
`docs/OBSERVABILITY.md`), so this is currently per-container/per-host only.

## Scaling a service

```bash
docker compose -f docker-compose.prod.yml up -d --no-deps --scale <service>=<N> <service>
```

Every service's rate limiting (`packages/throttler`) and internal-auth nonce tracking
(`packages/internal-auth`) are Redis-backed, so this is safe to do without per-instance state
issues for those specific concerns - confirmed via source, not assumed. Connection pool sizing
(`extra: { max: 10 }` or `max: 20` for `migration-center` - see each service's `app.module.ts`) is
per-instance; scaling N replicas means up to `N * max` connections against the single shared
Postgres database, which has no connection-count safeguard of its own in this repository.

## Running migrations

See `docs/MIGRATIONS.md` for the full migration lifecycle. Quick reference:
```bash
npm run migrate:validate         # static check, no DB needed
npm run migrate:all              # apply pending migrations, all services
npx turbo run migration:show --filter=./apps/backend/*   # what's applied/pending
bash scripts/rollback-database.sh --filter ./apps/backend/<service>   # revert one service's last migration
```

## Common tasks

| Task | Command |
|---|---|
| Rebuild + redeploy one service | `docker compose -f docker-compose.prod.yml up -d --build <service>` |
| Restart one service | `docker compose -f docker-compose.prod.yml restart <service>` |
| Check pending migrations before a deploy | `npx turbo run migration:show --filter=./apps/backend/*` |
| Rotate a secret | See `RUNBOOK.md`'s Secret rotation section - note `PWT_MS_INTERNAL_AUTH_SECRET` requires an all-services-at-once restart |
| Verify no committed secrets before a push | `.gitleaks.toml` config now runs in CI automatically; run the same check locally with `docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest detect --source=/repo --config=/repo/.gitleaks.toml --no-git` |

## What's not automated (operator judgment required)

- Production deployment itself (manual, per `DEPLOYMENT.md` - no `deploy-production` CI job exists)
- Database/MinIO/Keycloak backups (manual commands exist, `BACKUP.md` - no schedule automation)
- Certificate renewal (`RUNBOOK.md` - whatever ACME client fronts the real deployment, not managed here)
- Alerting on any of the above failing - no Alertmanager exists (`docs/OBSERVABILITY.md`)
