# Contributing Guide — ProWinTech Migration Suite

## Before changing a globally-shared package

`packages/internal-auth`, `packages/logger`, and `packages/health` are imported by every one of
the 20 backend services via a `@Global()` module. Unit tests for these packages mock every
constructor dependency directly, which means they **cannot** catch a dependency-injection wiring
bug - a constructor parameter NestJS's real DI container can't actually resolve. That exact class
of bug (a shared package's `tsconfig.json` missing `emitDecoratorMetadata`/`experimentalDecorators`,
producing native JS decorators with no `design:paramtypes` metadata; a constructor parameter typed
as a plain `string`/interface with no `@Optional()`) previously made every one of this repo's 20
services crash immediately on real startup while every unit test kept passing - see git history
for the fix. Passing unit tests for one of these three packages is **not sufficient evidence** that
a change to them is safe.

After changing any of these three packages, rebuild and boot a real service against it - this is
the only thing that actually exercises the same module-resolution path as production
(`node dist/main.js`, exactly what every Dockerfile's `CMD` runs):

```bash
npx turbo build --filter=@pwt-ms/auth --force   # or any other affected service
cd apps/backend/auth
PWT_MS_DB_HOST=localhost PWT_MS_DB_PORT=5432 PWT_MS_DB_USER=x PWT_MS_DB_PASS=x PWT_MS_DB_NAME=x \
PWT_MS_KEYCLOAK_JWKS_URI=http://localhost/x PWT_MS_KEYCLOAK_ISSUER=http://localhost/x \
PWT_MS_INTERNAL_AUTH_SECRET=test-secret-at-least-32-characters-long NODE_ENV=production \
node dist/main.js
```
A real database connection is not required to catch the DI-wiring class of bug specifically - look
for `[InstanceLoader] AppModule dependencies initialized` in the output. That log line only
appears after every constructor in every module (including the three global ones above) has
resolved successfully; it's fine if the process goes on to fail a real database connection
afterward (expected, with fake credentials) - what matters is that it gets that far without an
unhandled exception first. Kill the process (Ctrl+C) once you've confirmed this.

## Adding a new backend service

Use this checklist when adding a service to the monorepo.

### 1. Scaffold the app

```
apps/backend/{service-name}/
  src/
    main.ts
    app.module.ts
    {feature}/
      {feature}.module.ts
      {feature}.controller.ts
      {feature}.service.ts
      dto/
        create-{feature}.dto.ts
      entities/
        {feature}.entity.ts
      migrations/   (empty initially)
    data-source.ts
  package.json
  tsconfig.json
  Dockerfile
  .eslintrc.js
  jest.config.js
```

### 2. main.ts pattern

Every service must configure:

```typescript
app.use(helmet({ /* full CSP config — copy from discovery/src/main.ts */ }));
app.enableCors({ origin: (process.env.PWT_MS_CORS_ORIGINS ?? '').split(','), ... });
app.use(compression());
app.useGlobalPipes(new ValidationPipe({
  whitelist: true, transform: true, forbidNonWhitelisted: true, stopAtFirstError: false,
}));
app.useGlobalFilters(new AllExceptionsFilter(logger));
app.enableShutdownHooks();
```

### 3. TypeORM data-source.ts

```typescript
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { YourEntity } from './path/entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [YourEntity],
  migrations: ['src/migrations/**/*.ts'],
  // Required - every service connects to the same physical database by
  // default. Without a distinct name here, this service's applied-migration
  // bookkeeping shares the plain 'typeorm_migrations' table with anything
  // else that also forgot to set this, and migrations silently skip/collide
  // (see commit 76eb052). Use 'typeorm_migrations_{service-name}'.
  migrationsTableName: 'typeorm_migrations_your_service',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
```

### 4. package.json scripts

```json
{
  "scripts": {
    "build": "nest build",
    "dev": "nest start --watch",
    "test": "jest",
    "test:cov": "jest --coverage",
    "migration:run": "typeorm-ts-node-commonjs migration:run -d src/data-source.ts",
    "migration:show": "typeorm-ts-node-commonjs migration:show -d src/data-source.ts",
    "migration:generate": "typeorm-ts-node-commonjs migration:generate src/migrations/Migration -d src/data-source.ts",
    "migration:revert": "typeorm-ts-node-commonjs migration:revert -d src/data-source.ts"
  }
}
```

### 5. Dockerfile

Copy the 4-stage pattern from `apps/backend/discovery/Dockerfile`. Replace:
- The service name in the COPY commands
- The exposed port
- The health check URL

### 6. Register with gateway

In `apps/backend/gateway/src/proxy/proxy.module.ts`, add the new service's upstream URL:

```typescript
{ path: '/your-service', upstream: process.env.PWT_MS_YOUR_SERVICE_URL },
```

Add `PWT_MS_YOUR_SERVICE_URL=http://your-service:PORT` to:
- `.env.example`
- `infrastructure/docker-compose.services.yml`
- `infrastructure/docker-compose.prod.yml`

### 7. Register in turbo.json

Add the package name to `turbo.json` pipeline entries where needed.

### 8. Add to CI

Add a docker build step in `.github/workflows/ci.yml` for the new service.

## Writing migrations

Every migration in this repo so far only creates brand-new tables on a database no service has
shipped against yet (`CREATE TABLE` / `CREATE INDEX`, nothing altering a table real users already
have rows in). That will not stay true forever, so the following applies to any migration that
touches a table that may already have rows or already-deployed code reading it - which, once this
ships, is every table.

**Never edit a migration once it has been merged to `main`.** If it's wrong, write a new,
forward-only migration that corrects it. This preserves the applied-migration history recorded in
every service's `typeorm_migrations_<service>` table (see `AGENTS`/history in commit `76eb052` for
why that table exists per-service in the first place).

**Before opening a PR with a new migration:**
```bash
npm run migrate:validate          # static check: filename/class/name consistency, no duplicate timestamps
npm run migrate:all               # apply it against a real (disposable) Postgres
```
CI's "Rollback Validation" job (`.github/workflows/ci.yml`) will additionally seed data, revert
your migration, and reapply it automatically - you don't need to script that yourself, but a
migration whose `down()` doesn't cleanly undo its `up()` will fail that job.

**Adding a NOT NULL column to a table that may already have rows:** don't add it NOT NULL in one
step - existing rows have no value to satisfy the constraint. Add it nullable, backfill in the same
or a following migration, then add the NOT NULL constraint in a later migration once you've
confirmed the backfill is complete. This is the general "expand/contract" pattern: add the new
shape, migrate data and readers over to it, only remove/constrain the old shape once nothing still
depends on it. The same applies to renaming or dropping a column - a straight rename breaks any
already-deployed instance of the old code that's still running mid-rollout; add the new column,
dual-write, migrate reads, then drop the old column in a later migration.

**Adding a foreign key to a table that may already have rows:** a plain `ADD CONSTRAINT ...
FOREIGN KEY` takes a lock that validates every existing row before releasing, which can stall
writes on a large table for the duration. Add it `NOT VALID` first (takes the constraint effect
for new/updated rows immediately, near-instant lock), then run `VALIDATE CONSTRAINT` in a separate
statement (takes a much lighter lock, can run concurrently with normal traffic):
```sql
ALTER TABLE "child" ADD CONSTRAINT "FK_x" FOREIGN KEY ("parentId") REFERENCES "parent"("id") NOT VALID;
ALTER TABLE "child" VALIDATE CONSTRAINT "FK_x";
```

**Adding an index to a table that may already have rows:** a plain `CREATE INDEX` holds a lock
that blocks writes to the table for its full duration. Use `CREATE INDEX CONCURRENTLY` instead.
Postgres does not allow `CONCURRENTLY` inside a transaction block, and TypeORM wraps every
migration in a transaction by default - opt out on the specific migration class:
```typescript
export class AddSomeIndex170...  implements MigrationInterface {
  name = 'AddSomeIndex170...';
  transaction = false; // required for CREATE INDEX CONCURRENTLY

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX CONCURRENTLY "IDX_x" ON "table" ("col")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX CONCURRENTLY "IDX_x"`);
  }
}
```

**Writing `down()`:** it must be the exact inverse of `up()` - restoring the prior schema, not just
"something reasonable." For a migration that only creates new tables, `down()` dropping them is
correct and sufficient (that's every migration in this repo today). For anything that alters an
existing table, `down()` needs to restore the previous column/constraint/index state precisely.
Never use an unconditional `DELETE` in `down()` - see the rollback-correctness review in this
repo's production-readiness audit trail for why that specific pattern is treated as an automatic
correctness bug, not a style preference.

## Adding a new frontend page

1. Create `apps/frontend/web/src/app/[locale]/(app)/{route}/page.tsx`
2. Add `'use client';` at the top
3. Use `useTranslations('{namespace}')` for i18n
4. Add the namespace to `packages/i18n/src/locales/en.ts` (and de.ts, fr.ts)
5. Add a `NavItem` to `Sidebar.tsx` (key, href, icon)
6. API calls go through `api.get/post/patch/delete` from `@/lib/api-client`

## Testing standards

- Unit tests: co-located `*.spec.ts` files, Jest, `@nestjs/testing`
- Integration tests: `test/integration/*.integration.spec.ts`, real PostgreSQL 16 + Redis 7
- E2E tests: `test/e2e/*.e2e-spec.ts`, all services running
- Coverage target: 80% on lines, functions, branches, statements

## Commit conventions

```
feat: add AD migration LDAP scan job
fix: correct JWT expiry check in auth guard
chore: update @pwt-ms/tracing to 1.3.0
```

Type prefixes: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`, `perf`.