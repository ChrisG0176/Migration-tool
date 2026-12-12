# M5 CI/CD baseline

Date: 2026-12-01
Repository: `ChrisG0176/Migration-tool`
Branch: `main`
Revision audited: `df6b625a54bb9a234daeca7c9dd7f067ac4c0cfd`

## Verified baseline

- The worktree was clean before the current M5 implementation; the current change set also contains the queue readiness integration being verified alongside M5.
- Docker Engine 29.9.3 and Docker Compose v5.7.0 were previously verified on this host.
- PostgreSQL 16, Redis 7, and Keycloak 24 were previously running and healthy. Application services were not running.
- The repository has 20 backend Dockerfiles and one frontend Dockerfile. Development Compose owns build contexts; production Compose consumes published `${IMAGE_REPOSITORY_PREFIX}-...:${IMAGE_TAG}` images. The registry host and repository prefix are protected deployment configuration, not repository defaults.
- Production Compose pins MinIO by digest and rejects a missing `IMAGE_TAG`; it contains no `latest` application image fallback.
- Root scripts provide `npm ci`, `npm run lint`, `npm test`, `npm run build`, `npm run test:integration`, and `npm run migrate:validate`. There is no separate root `typecheck` script, so CI uses TypeScript compiler checks and the existing Turbo build.
- Existing Woodpecker images are pinned to server/agent `v3.21.0`, with localhost-only UI binding and internal gRPC.

## Existing CI/CD audit

The native Woodpecker files cover validation, security, release, Windows builds, migration-agent packaging, and deployment. The prior release pipeline incorrectly attempted to build from production Compose, which has image references rather than build contexts. M5 replaces that assumption with a build-from-development-context strategy and explicit immutable-release evidence.

GitHub Actions and any remaining deployment automation are not removed in this change because Woodpecker GitHub OAuth, webhook delivery, registry publishing, and an authorised deployment have not yet been verified. Removing the fallback before those gates are proven would create an unverified release gap.

## External blockers

- Real Woodpecker `.env` values are absent: GitHub OAuth client/secret, administrator, host, and agent secret.
- No public HTTPS Woodpecker hostname or OAuth callback is available.
- No production `.env.production` with real credentials is present.
- Registry authentication and immutable application image publication have not been verified.
- No authorised staging/production host, deployment credentials, signing service, Windows agent, or migration lab is available in this workspace.

## Acceptance status

Completed in repository: configuration and pipeline scaffolding, non-destructive preflight and explicit rollback controls, production image immutability guard, security/SBOM pipeline scaffolding, and queue readiness integration.

Not claimed: live Woodpecker server, GitHub OAuth, repository activation, successful Woodpecker run, published image digests, staging deployment, production approval, production deployment, or tested rollback.
