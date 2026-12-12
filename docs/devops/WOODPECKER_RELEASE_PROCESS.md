# Woodpecker release process

Validation and security pipelines must pass before a release. Container release jobs publish only the immutable `CI_COMMIT_SHA` reference and record registry digests. The registry host and repository prefix are supplied as protected Woodpecker secrets; no registry namespace is assumed by the repository. Windows desktop and migration-agent jobs require a dedicated Windows agent and produce checksums/SBOM metadata.

Production deployment is never a normal push, tag, or staging action. It requires a Woodpecker `deployment` event targeting `production` with task `migration` on `main`, a restricted `deployment=production` agent, protected deployment credentials, an approved release, successful validation/security jobs, verified artifacts, an approved environment, and an independent authorization decision. Rollback is a separate, tested operation.
