# Migration Validation Report

Every migration file in this repository (20 files, 19 backend services with a database) was read
in full and independently verified against the criteria below. `packages/database`'s two
migrations were also read in full before that package was removed (see the "architecture cleanup"
commit `6805c9e`) and are noted here for completeness since their removal is itself a migration
finding.

This report is a point-in-time snapshot. Re-run `npm run migrate:validate` (checks name/filename/
class-name consistency and `migrationsTableName` uniqueness automatically) and the CI "Rollback
Validation" job (checks revert/reapply correctness against a real database) before trusting this
document after any migration file changes - see `scripts/validate-migrations.mjs` and
`scripts/verify-rollback.mjs`.

## Ordering

Every service uses glob-based discovery (`migrations: ['src/migrations/**/*.ts']` in each
`src/data-source.ts`), and TypeORM orders discovered migrations by their numeric timestamp prefix,
not filesystem order. All 20 files use a 13-digit epoch-millisecond timestamp prefix, so string
sort and numeric sort agree - there is no ordering ambiguity today. 18 of 19 services have exactly
one migration; `migration` (the service, workspace name `@pwt-ms/migration-svc`) has two:
`1719446400000-InitialSchema.ts` then `1719446400001-AddReliabilityTables.ts` - correctly ordered
one millisecond apart.

## Dependencies / foreign keys

Real `FOREIGN KEY` constraints exist in exactly one migration:
`apps/backend/migration-center/src/migrations/1719446400000-InitialSchema.ts` - 5 child tables
(`migration_phases`, `migration_tasks`, `migration_checkpoints`, `migration_rollbacks`,
`hyperv_vms`) each `REFERENCES` a parent created earlier in the same file
(`migration_projects`, `hyperv_hosts`), all `ON DELETE CASCADE`. Verified every referenced parent
table is created before the child table that references it within that file - Postgres would
reject the migration outright at `up()` time otherwise, so this is a hard constraint, not a style
choice, and it holds.

Every other service uses plain `VARCHAR`/`UUID` "reference" columns (e.g. `waveId`, `assetId`,
`migrationProjectId`) with **no** `FOREIGN KEY` constraint. This means referential integrity
between e.g. `wave_assets.waveId` and `migration_waves.id` is enforced only in application code,
not the database. This is a real, verified schema-design gap (a wave could be deleted while
`wave_assets` rows referencing it survive as orphans) but is a design decision spanning 18
services' entity models, not a migration correctness bug - flagged in the repository audit
section of the final report, not fixed here per "never redesign the architecture."

## Rollback correctness (`down()`)

All 20 `down()` methods reviewed line by line. Zero unconditional `DELETE` statements anywhere.
Every `down()` either:
- Drops only the table(s)/index(es) that migration's own `up()` created (18 single/multi-table
  services with no FKs - ordering is moot since there's no FK dependency to respect, but every one
  still only touches its own tables), or
- Drops in strict child-before-parent order where real FKs exist (`migration-center`'s `down()`:
  `standalone_servers, hyperv_vms, hyperv_hosts, hyperv_clusters, activity_log,
  migration_rollbacks, migration_checkpoints, migration_tasks, migration_phases,
  migration_projects` - every FK-child table appears before the parent it references), or
- Reverts only what its own migration added, leaving earlier migrations' tables untouched
  (`migration` service's `AddReliabilityTables.down()` drops only `migration_locks`,
  `migration_progress`, `idempotency_keys` - the three tables its own `up()` created - and does
  not touch `migration_plans`/`ai_recommendations` from the earlier `InitialSchema` migration).

This last point was live-verified, not just read: `scripts/verify-rollback.mjs`'s CI run seeds a
row into both the `migration` service's earlier and later migration's tables, reverts, and
confirms the earlier table/row survive while the later one is gone - this is the one place in the
repository where "reverted the last migration" is actually distinguishable from "reverted
everything," and it passes.

`packages/database`'s two migrations (now removed) also had correct `down()` ordering - noted for
completeness since they were read as part of this audit before removal, not because they're still
relevant to the live schema.

## Extension ordering

`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"` appears as the first statement in every migration
that uses `uuid_generate_v4()` as a column default - verified present and ordered first in all 20
files. (Commit `5544881`, predating this review, fixed the one place this was previously wrong -
`discovery`'s migration - confirmed still correct today.)

## Transaction mode

No migration sets `transaction = false` on its class, and none uses `CREATE INDEX CONCURRENTLY`
(which requires that setting - see `CONTRIBUTING.md`'s "Writing migrations" section, added in this
engagement, for the pattern to use when a future migration needs it). All 20 migrations run inside
TypeORM's default per-migration transaction, which is correct for their content (plain
`CREATE TABLE`/`CREATE INDEX` on a fresh, non-concurrent-safe-required schema).

## Migration names / duplicate names / registration

There is no central registry file to register a migration in - discovery is filesystem-glob-based
per service. The equivalent failure modes (a migration's filename, exported class name, and `name`
field drifting out of sync; two migrations in the same service sharing a timestamp; a service's
`migrationsTableName` colliding with another service's) are all covered by
`scripts/validate-migrations.mjs`, run in CI. Current result: 19 distinct `migrationsTableName`
values (dropped from 20 after `packages/database`'s removal), zero naming/timestamp violations
across all 20 files.

## Summary

| Check | Result |
|---|---|
| Ordering | ✅ No ambiguity - all timestamps unique and consistently formatted |
| Foreign key correctness | ✅ Correct where present (migration-center); absent elsewhere (design gap, not a bug) |
| Rollback correctness | ✅ Zero bugs found across all 20 `down()` methods; live-verified via CI |
| Extension ordering | ✅ Correct in all 20 files |
| Transaction mode | ✅ Correct for current content; forward-looking guidance added for future `CONCURRENTLY` use |
| Duplicate names / registration | ✅ Zero violations; now statically enforced in CI (`migrate:validate`) |
