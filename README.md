# ProWinTech Migration Suite

Enterprise-grade MSP infrastructure migration platform built on a Turborepo 2 monorepo.

## What it does

ProWinTech Migration Suite orchestrates end-to-end infrastructure migrations: network topology capture, VM/cloud/AD migration job management, DNS cutover, AI-powered runbooks and troubleshooting, risk analysis, and migration planning — all surfaced through a Next.js 15 web interface and governed by Keycloak SSO.

## Architecture at a glance

| Layer | Technology |
|---|---|
| Monorepo | Turborepo 2, npm workspaces |
| Backend | 20 × NestJS 10 microservices (ports 3100–3119) |
| Frontend | Next.js 15 (App Router), TailwindCSS, next-intl |
| Desktop | Tauri 2 (deferred — see docs/DESKTOP.md) |
| Auth | Keycloak 24 (realm: pwt-migration, client: pwt-migration-web) |
| Database | PostgreSQL 16, TypeORM 0.3, Redis 7 |
| Observability | OpenTelemetry, Prometheus, Grafana |
| Storage | MinIO (S3-compatible) |
| CI/CD | GitHub Actions (.github/workflows/ci.yml) |

## Quick start

### Prerequisites
- Docker 24+ and Docker Compose V2
- Node.js 22 (for local development)
- 16 GB RAM recommended

### 1. Configure environment
```bash
cp .env.example .env.local
# Edit .env.local — at minimum set PWT_MS_INTERNAL_AUTH_SECRET:
openssl rand -hex 32
```

### 2. Start infrastructure
```bash
docker compose -f infrastructure/docker-compose.services.yml up -d
```

### 3. Bootstrap Keycloak
```bash
npm run keycloak:bootstrap
# Verifies the realm import and creates the local seed users
# (admin@pwt-migration.local / Admin@ProWinTech1). Local development only.
```

### 4. Install dependencies and build
```bash
npm install
npm run build
```

### 5. Start all services (development)
```bash
npm run dev
# Frontend: http://localhost:3000
# Gateway:  http://localhost:3100
```

## Project structure

```
prowintech-migration-suite/
├── apps/
│   ├── backend/          # 20 NestJS microservices
│   │   ├── gateway/      # API gateway + JWT validation (port 3100)
│   │   ├── discovery/    # Asset discovery (3101)
│   │   ├── topology/     # Network snapshots (3102)
│   │   ├── migration/    # Wave orchestration (3103)
│   │   ├── dns/          # DNS migration (3104)
│   │   ├── ad-migration/ # Active Directory jobs (3105)
│   │   ├── vm-migration/ # VM migration jobs (3106)
│   │   ├── cloud-migration/ (3107)
│   │   ├── install-wizard/  (3108)
│   │   ├── ai-runbook/      (3109)
│   │   ├── troubleshoot/    (3110)
│   │   ├── reports/         (3111)
│   │   ├── auth/            (3112)
│   │   └── ... (3113–3119)
│   ├── frontend/web/     # Next.js 15 (port 3000)
│   └── desktop/          # Tauri desktop wrapper (deferred)
├── packages/
│   ├── types/            # Shared TypeScript types
│   ├── database/         # TypeORM base config
│   ├── auth-guard/       # Keycloak JWT guard
│   ├── logger/           # Pino structured logger
│   ├── metrics/          # Prometheus metrics
│   ├── health/           # NestJS health checks
│   ├── throttler/        # Redis-backed rate limiting
│   ├── internal-auth/    # HMAC service-to-service auth
│   ├── tracing/          # OpenTelemetry tracer
│   ├── i18n/             # Translations (en, de, fr)
│   └── ...
├── infrastructure/
│   ├── docker-compose.services.yml   # Dev infrastructure (PG, Redis, KC, MinIO, OTEL)
│   ├── docker-compose.prod.yml       # Production full-stack
│   └── keycloak/realm-export.json   # Realm, roles, clients, protocol mappers (no users)
├── test/
│   ├── e2e/              # End-to-end API tests (jest)
│   └── integration/      # PostgreSQL/Redis integration tests (jest)
├── scripts/
│   └── keycloak-bootstrap.sh
├── .env.example
└── .github/workflows/ci.yml
```

## Available scripts

| Command | Description |
|---|---|
| `npm run dev` | Start all services in watch mode |
| `npm run build` | Turbo build all packages and services |
| `npm run lint` | Run ESLint across the monorepo |
| `npm run test` | Run all unit tests |
| `npm run test:cov` | Unit tests with coverage |
| `npm run test:integration` | Integration tests (requires PostgreSQL 16 + Redis 7) |
| `npm run test:e2e` | E2E API tests (requires all services running) |
| `npm run migrate:all` | Run TypeORM migrations on all services |
| `npm run keycloak:bootstrap` | Verify the Keycloak realm and create local seed users (refuses non-local hosts) |

## Seed users (local development only)

Created by `npm run keycloak:bootstrap`, which only runs against a local Keycloak. They are
**not** in the realm export, so production never gets them. For production users, and to remove
seed users from deployments created before this change, see `scripts/keycloak-prod-users.sh` and
[DEPLOYMENT.md](DEPLOYMENT.md#2-first-keycloak-login).

| Email | Password | Roles |
|---|---|---|
| admin@pwt-migration.local | Admin@ProWinTech1 | admin |
| engineer@pwt-migration.local | Engineer@ProWinTech1 | engineer |
| viewer@pwt-migration.local | Viewer@ProWinTech1 | viewer |

## Adding a new service

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full checklist.

## Production deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for Docker, environment variables, and health checks.