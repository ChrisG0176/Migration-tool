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
| `PWT_MS_DB_PASS` | Yes | Strong password |
| `PWT_MS_REDIS_PASSWORD` | Yes | Strong password |
| `PWT_MS_KEYCLOAK_ADMIN_PASSWORD` | Yes | Keycloak admin |
| `KC_DB_PASSWORD` | Yes | Keycloak's DB password |
| `PWT_MS_OPENAI_API_KEY` | Recommended | AI features (runbook, planning, troubleshoot) |
| `PWT_MS_ANTHROPIC_API_KEY` | Optional | Fallback AI provider |
| `PWT_MS_GATEWAY_PUBLIC_URL` | Yes | e.g. `https://api.acme.com` |
| `NEXT_PUBLIC_GATEWAY_URL` | Yes | Same as above |
| `PWT_MS_CORS_ORIGINS` | Yes | Frontend domain, e.g. `https://app.acme.com` |
| `IMAGE_TAG` | Yes | Docker image tag, e.g. `v1.2.0` |

## 2. Pull images (CI/CD builds and pushes)

```bash
docker login ghcr.io
docker compose -f docker-compose.prod.yml pull
```

Or build locally:

```bash
IMAGE_TAG=local npm run build:docker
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
- `GET /health` — NestJS Terminus health check
- `GET /metrics` — Prometheus exposition format

The Docker healthcheck for each container polls `/health` every 30 s with a 60 s start period.

Check gateway:
```bash
curl https://api.acme.com/health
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

## 9. Backup

```bash
# PostgreSQL
pg_dump -U pwt-migration pwt-migration | gzip > pwt-migration-$(date +%Y%m%d).sql.gz

# MinIO
mc mirror minio/pwt-migration-artifacts ./backups/minio/

# Keycloak realm
docker exec keycloak /opt/keycloak/bin/kc.sh export \
  --realm pwt-migration --dir /opt/keycloak/data/export
```

## 10. Troubleshooting

| Symptom | First check |
|---|---|
| 401 on all API calls | Check `PWT_MS_KEYCLOAK_JWKS_URI` is reachable from gateway container |
| Services fail to connect | Check `PWT_MS_DB_HOST`, `PWT_MS_REDIS_URL`, and internal network |
| Missing AI responses | Verify `PWT_MS_OPENAI_API_KEY` and `PWT_MS_ANTHROPIC_API_KEY` |
| High latency | Check Redis connection for throttler and Prometheus metrics |
| CORS errors | Ensure `PWT_MS_CORS_ORIGINS` includes the exact frontend origin |

For live debugging: `docker compose -f docker-compose.prod.yml logs -f gateway`