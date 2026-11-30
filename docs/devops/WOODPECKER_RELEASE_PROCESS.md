# Woodpecker release process

Validation and security pipelines must pass before a release. Container release jobs publish only immutable versioned tags and record digests. Windows desktop and migration-agent jobs require a dedicated Windows agent and produce checksums/SBOM metadata.

Production deployment is never a normal push action. It requires a protected manual event on `main`, protected deployment credentials, an approved release, successful validation/security jobs, verified artifacts, an approved environment, and an independent authorization decision. Rollback is a separate, tested operation.
