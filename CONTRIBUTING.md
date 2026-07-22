# Contributing Guide — ProWinTech Migration Suite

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