# Production rollback guide

Rollback is an application-image rollback, not a database-schema downgrade. First verify that the target release tag resolves to the complete immutable image set recorded in the release digest manifest and that its schema is compatible with the currently deployed database. Do not remove persistent volumes and do not run migrations in reverse automatically.

Use the protected deployment host after an authorised incident decision:

```powershell
.scriptsproduction-rollback.ps1 -ReleaseReference <immutable-release-reference> -ConfirmRollback
```

The script validates the reference and Compose configuration, writes a non-secret audit record, redeploys with `up -d --no-build`, and prints service status. If the target image is unavailable or validation fails, it makes no deployment change.
