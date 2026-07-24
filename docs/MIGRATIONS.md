# Migrations — index

This is an index, not a duplicate - each topic below is documented once, in the most relevant
place, to avoid the two copies drifting out of sync.

| Topic | Where |
|---|---|
| Architecture (discovery, per-service tracking tables, tooling) | `ARCHITECTURE.md` → "Migration strategy" |
| Writing a new migration (standards, `CREATE INDEX CONCURRENTLY`, expand/contract) | `CONTRIBUTING.md` → "Writing migrations" |
| Validation report (ordering, FK correctness, rollback correctness, current state) | `docs/MIGRATION_VALIDATION_REPORT.md` |
| Deployment procedure, rollback, app-vs-database-rollback distinction | `DEPLOYMENT.md` §8, §8b |
| Observability (audit logging, what's blocked on missing infrastructure) | `DEPLOYMENT.md` §8c |
| Migration failure / database outage runbooks | `RUNBOOK.md` |
| Known orphaned legacy migration package (removed) | see git history: `refactor(database): remove orphaned packages/database...` |

## Quick reference

```bash
npm run migrate:validate                                    # static validation, no DB
npm run migrate:all                                          # apply pending, all services
npm run migrate:revert                                       # revert last migration, all services (rarely what you want - see rollback-database.sh)
npx turbo run migration:show --filter=./apps/backend/*       # what's applied/pending
bash scripts/rollback-database.sh --filter ./apps/backend/<service>   # safe, confirmed, single-service revert
npx typeorm-ts-node-commonjs migration:generate src/migrations/Migration -d src/data-source.ts   # from within a service directory
```
