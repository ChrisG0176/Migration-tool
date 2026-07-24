# Security

Verified against source during this engagement. See individual commit messages for full evidence
trails; this is the consolidated summary.

## Authentication

**End-user (JWT/Keycloak)**: `packages/auth-guard` validates signature via Keycloak JWKS
(`jwks-rsa`, 10-minute cache), restricted to `algorithms: ['RS256']` (rules out `alg: none` and
HS256-confusion attacks), checks issuer and audience (`packages/auth-guard/src/services/jwks.service.ts`),
enforces expiry via `jsonwebtoken`. Both JWKS URI and issuer use `getOrThrow` (issuer was `get` -
silently skippable if unset - fixed in this engagement).

**Service-to-service (HMAC)**: `packages/internal-auth` signs `method\npath\nbody\ntimestamp\nnonce\nservice`
with HMAC-SHA256, `timingSafeEqual` comparison, 30-second timestamp window, and (added in this
engagement) Redis-backed nonce replay rejection - previously a captured valid request could be
replayed freely within the 30-second window.

## Transport

- **Client-facing**: TLS terminates at the reverse proxy (nginx/Caddy, `DEPLOYMENT.md` §7) - not
  managed by this repository's application code.
- **Database**: `PWT_MS_DB_SSL` (added in this engagement, default off) - the shipped
  `docker-compose.yml`/`docker-compose.prod.yml` Postgres has no TLS configured at all; forcing
  SSL unconditionally (the previous behavior, tied to `NODE_ENV=production`) meant this exact
  shipped configuration could never connect to its own database. Enable only against a genuinely
  TLS-terminated Postgres.
- **Redis**: password-protected in `docker-compose.prod.yml` (`--requirepass`). `packages/throttler`
  and `packages/health`'s Redis clients correctly use `PWT_MS_REDIS_URL` (which embeds the
  password). `packages/cache` and `packages/job-queue` did not pass a password at all (fixed in
  this engagement) - currently zero blast radius since neither package has any consumer in `apps/`.

## Least privilege

`infrastructure/postgres/init.sql` describes a genuinely least-privilege design (separate database
+ role per service) but is not wired into any Postgres container in any compose file - see
`infrastructure/postgres/README.md`. The database that's actually used
(`docker-compose.yml`/`.prod.yml`) has one shared role for every service, which is also the role
the official `postgres` Docker image grants cluster superuser during `initdb`. Not fixed as part of
this engagement - see that README for why (a real infrastructure/credential-provisioning change,
not a code change).

## Security headers

Consistent `helmet()` configuration across every service checked: CSP (`default-src 'self'`),
HSTS (1 year, includeSubDomains, preload), `frameguard: deny`, `hidePoweredBy`, `noSniff`,
`xssFilter`.

## Rate limiting

`packages/throttler` is Redis-backed (correctly shared across instances behind a load balancer,
not in-memory-per-instance). Global (`200 req/60s` default) and auth-specific (`10 req/60s`)
limiters applied suite-wide via `APP_GUARD`.

## CORS

Fail-closed default: `PWT_MS_CORS_ORIGINS` unset or empty results in `origin: false` (blocks all
cross-origin requests), not a wildcard - confirmed consistent across every `main.ts` checked.

## Secrets

`.env.production` and a stray duplicate (`.env - Kopie.production`) were committed to git history
(fixed in this engagement: untracked going forward, `.gitignore` gap that permitted it fixed). Git
history itself was not rewritten - see the commit message for that change for why, and the
rotation recommendation for anyone who has cloned this repository's history.

## CI/CD

- `npm audit --audit-level=critical` blocks merges (added in this engagement, after resolving the
  repo's one existing critical finding - a vitest major-version bump).
- `--audit-level=high` reports but does not block (23 existing findings, not triaged as part of
  this engagement).
- Secret scanning (gitleaks CLI) and CodeQL (javascript-typescript) run on every push/PR.
- SBOM (CycloneDX) generated and retained for 90 days on every `security-scan` run.
- Every pushed container image gets a build provenance attestation (GitHub-native, keyless via
  OIDC) and a Trivy scan (CRITICAL severity).

## Known, accepted risks (not fixed in this engagement)

| Risk | Why not fixed | Where documented |
|---|---|---|
| Shared Postgres superuser role across all services | Requires new credentials + a real cutover plan for existing data | `infrastructure/postgres/README.md` |
| No RLS / DB-level tenant isolation anywhere | Would be a new architecture addition, not a fix to something broken | Migration Suite production-readiness review |
| 23 high-severity npm audit findings | Not triaged individually as part of this engagement | this file, CI `security-scan` job output |
| Historical git commits still contain `.env.production`'s values | Purging requires rewriting repository history - destructive, needs explicit owner authorization | commit removing `.env.production` from tracking |
| `packages/cache`/`packages/job-queue` Redis clients had no auth (now fixed) but remain unused | N/A - fixed regardless of current blast radius | commit fixing the password field |
