# Hyper-V export/import execution strategy

The first migration execution vertical slice is deliberately limited to source-preserving V2V export/import.

## Execution boundary

An approved plan with `method: export-import` must include an operator-provisioned shared `transferPath`. The queue worker loads the prior migration-step checkpoint, performs a fresh inventory preflight when the internal inventory client is configured, and fails closed if capability evidence is missing or stale. The executor then:

1. Resolves the source and target host snapshots and managed WinRM credentials immediately before use.
2. Exports each selected VM on the source with `Export-VM`.
3. Imports the exported VM on the target with `Import-VM -Copy -GenerateNewId`.
4. Persists an imported-VM checkpoint after each completed pair.
5. Validates that each imported VM exists on the target.

The source VM is never deleted, stopped, or cut over. Destination overwrite is not enabled. Rollback and cutover are separate future strategies.

## Recovery and idempotency

An interrupted export/import raises a structured error containing the last safe checkpoint. Resuming a plan skips completed VM IDs and resumes an export that already completed at the import phase. A completed checkpoint produces no duplicate remote command.

## Verification boundary

Unit tests use injected remote-command and execution adapters. They verify command ordering, source preservation, validation failures, export/import failures, duplicate protection, and checkpoint recovery. They do not prove credentials, WinRM transport, Hyper-V capability, storage access, or a real migration lab. Real activation still requires a dedicated isolated Hyper-V lab, live capability probes, managed credentials, and an operator-approved test plan.
