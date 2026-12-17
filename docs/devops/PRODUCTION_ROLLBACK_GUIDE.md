# Production rollback guide

Rollback is an application-image rollback, not a database-schema downgrade. First verify that the target Git commit SHA resolves to the complete immutable image set recorded in the release digest manifest and that its schema is compatible with the currently deployed database. Do not remove persistent volumes and do not run migrations in reverse automatically.

Use the protected deployment host after an authorised incident decision:

```powershell
.\scripts\production-rollback.ps1 -ReleaseReference <git-commit-sha> -ConfirmRollback
```

The script validates the reference against the complete release digest manifest, runs the centralized non-destructive production preflight (including environment, Docker daemon, monitoring, TLS, and release gates), checks registry availability and Compose configuration, writes a non-secret audit record, redeploys with `up -d --no-build`, and requires every service to be running with any reported health check healthy. If the manifest, preflight, target image, validation, or post-rollback health is unavailable, it fails rather than reporting completion.
