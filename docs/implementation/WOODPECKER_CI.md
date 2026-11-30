# Woodpecker CI

The repository uses [`.woodpecker.yml`](../../.woodpecker.yml) as its authoritative CI/CD pipeline. GitHub Actions workflow files are intentionally not present.

## Required repository secrets

Configure these in Woodpecker before enabling the repository pipeline:

- `pwt_ms_internal_auth_secret` — test-only internal service signing secret.
- `prod_host` — production SSH host.
- `prod_user` — production SSH user.
- `prod_ssh_key` — private deployment key.
- `production_image_tag` — immutable image tag to deploy.
- `deploy_production` — set to the exact string `true` only for an approved production run.

The test secret must not be reused as a production credential. Production secrets should be protected and available only to the repository's manual deployment event.

## Pipeline gates

Pushes and pull requests on `main` and `develop` run lint/type-check, unit tests, integration tests, migration validation, rollback validation, security scanning, and a complete build. Integration and migration steps use the `postgres` and `redis` Woodpecker services declared in the pipeline.

Production is a separate manual step after all build gates. The step requires the protected deployment secrets and checks `deploy_production=true` before invoking SSH. A normal push or pull request cannot deploy production.

## Woodpecker host requirements

The Woodpecker server must have the Docker pipeline runner enabled, repository webhooks configured, and the repository trusted for service containers. The production host must already contain `/opt/prowintech-migration-suite`, `docker-compose.prod.yml`, migration tooling, and the pinned images referenced by `production_image_tag`.
