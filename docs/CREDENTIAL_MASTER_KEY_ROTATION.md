# Credential master-key rotation

The credential vault supports a versioned master-key ring. New records use the active
`PWT_MS_CREDENTIAL_MASTER_KEY` and `PWT_MS_CREDENTIAL_MASTER_KEY_ID`; old versions remain
decryptable through `PWT_MS_CREDENTIAL_MASTER_KEYS` until re-encryption is complete.

## Procedure

1. Take and verify a production database backup. Keep the current active key in the
   protected secret store; losing it before rotation completes makes old ciphertext
   unrecoverable.
2. Generate a new 32-byte base64 key in the secret manager. Do not write it to Git or
   print it in a terminal or CI log.
3. Configure the service with the new key and ID, while retaining the old key in the
   comma-separated `PWT_MS_CREDENTIAL_MASTER_KEYS` ring, for example
   `v1:<old-key>` while the active key is `v2`.
4. Restart the migration-center service and verify its health/readiness endpoint.
5. Obtain a short-lived administrator bearer token through the normal identity provider
   and put it in the process environment as `PWT_ROTATION_BEARER_TOKEN`.
6. Run the operator script with explicit confirmation:

   ```powershell
   $env:PWT_ROTATION_BEARER_TOKEN = '<short-lived-admin-token>'
   ./scripts/rotate-credential-master-key.ps1 `
     -ApiBaseUrl 'https://migration.example.invalid' `
     -ConfirmRotation
   Remove-Item Env:PWT_ROTATION_BEARER_TOKEN
   ```

   Replace the example URL with the actual protected API URL; the placeholder is not a
   production hostname. The response contains only the active version and row counts.
7. Verify the audit event `credential.master-key.rotate`, application readiness, and a
   non-destructive credential resolution test for each supported credential kind.
8. After an independent backup and recovery check, remove the retired key from the ring
   and restart the service. Retain the audit evidence with the release record.

The endpoint is admin-only and updates only rows belonging to the authenticated tenant in
one database transaction. A failed decrypt or write rolls the transaction back. The
endpoint does not expose ciphertext or plaintext. Database schema downgrade is not part
of this procedure.

## Current status

The code path and script are implemented, but no live rotation drill is claimed until a
real protected environment, production key ring, backup, and recovery target are
available.
