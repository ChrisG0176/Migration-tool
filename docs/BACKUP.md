# Production backup and restore runbook

The production backup command is scoped to the named Compose project and performs no application deployment:

```powershell
.\scripts\backup-production.ps1 -Destination artifacts/production-backups
```

It first requires the PostgreSQL, MinIO, and Keycloak services to be running, then creates a non-empty PostgreSQL logical dump and read-only archives of the MinIO and Keycloak data volumes. The generated JSON metadata records SHA-256 hashes for every backup file so an operator can verify transfer integrity before a restore drill. The backup directory must be protected by the host’s access controls and copied to independent storage. The script does not print credentials.

Verify a backup set before transfer or restore:

```powershell
.\scripts\verify-production-backup.ps1 -Source artifacts/production-backups
```

Verification is non-destructive. It selects the newest manifest unless `-Manifest` is supplied, requires PostgreSQL, MinIO, and Keycloak artifacts, and fails on missing, empty, unexpected, or checksum-mismatched files.

## Restore drill

Restore must be tested against an isolated Compose project and disposable copies of the volumes before production recovery is approved. Verify PostgreSQL consistency, object availability, Keycloak realm/login behavior, and application health. Never overwrite production volumes directly from an unverified archive, and never roll back production database schemas automatically.

The repository contains backup automation and a pre-restore integrity verifier, but no production restore drill is claimed until a real deployment host, backup destination, and isolated recovery target are provisioned.
