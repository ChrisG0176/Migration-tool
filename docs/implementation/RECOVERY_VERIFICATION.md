# Recovery verification boundary

`MigrationEngine.verifyRecovery` is the shared safety boundary for recovery verification. Callers must first transition a plan to `recovering`, then provide injected probes that re-check the source after recovery.

The engine records each probe's fresh `ValidationEvidence`. An empty probe set is rejected. A probe exception is converted to explicit `unknown` evidence, and any non-`pass` result transitions the plan to `recovery-failed`. Only an all-pass result transitions the plan to `recovery-verified`.

The method does not connect to WinRM, SSH, guest agents, or real hosts itself. Executor services must supply those adapters and persist the returned engine state/evidence; no real recovery or destructive operation was performed by this increment.
