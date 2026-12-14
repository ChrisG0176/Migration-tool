# Architecture Decisions — Hyper-V V2V + P2V Release

Owner: Agent 1 (Lead Architect). Status values: **Proposed** (awaiting review), **Accepted**, **Superseded**.
Every decision below is grounded in the repository analysis of 2026-11-10 (see `IMPLEMENTATION_STATUS.md` §1).

---

## ADR-001 — Release scope: Hyper-V→Hyper-V and Physical→Hyper-V only
**Status:** Proposed
**Context:** The repo contains 20 services, many cloud/VMware/AD oriented (`cloud-migration`, `vm-migration`, `ad-migration`, `dns`, vCenter/AWS/Azure adapters). None of them execute real migrations.
**Decision:** The initial release ships only V2V (Hyper-V→Hyper-V) and P2V (Windows/Linux physical→Hyper-V). Other services stay deployed but are not extended, and their UI entries are hidden behind a feature flag in M7. Source and target access goes through two interfaces in `packages/discovery-adapters`: `ISourceInventoryProvider` and `ITargetHypervisorProvider`. Adding a VMware or Azure provider later means implementing these interfaces, not changing the engine.
**Consequences:** No new provider code in this release. Existing vCenter/AWS/Azure adapters are not touched.

## ADR-002 — Service ownership (no new services)
**Status:** Proposed
**Context:** The required capabilities map onto existing services. Introducing new services would add deployment surface without need.

| Capability | Owning service | Rationale |
|---|---|---|
| Hyper-V host registration + discovery | `migration-center` (`hyperv-inventory`) | Already has the real WinRM adapter consumer, entities, queue, processor |
| Physical server registration + discovery | `migration-center` (`standalone-inventory`) | `standalone_servers` entity already has partitions, NICs, services; frontend targets it |
| Credential vault | `migration-center` (new `credentials` module) + `packages/credential-vault` | Inventory owns host registration; executors fetch via internal API (ADR-004) |
| Assessment engine | `risk-analysis` (new `assessment` module) + `packages/assessment-rules` | Existing risk service; rules are pure functions in a package for testability; AI stays explanatory only |
| Dependency mapping | `dependency` | Graph algorithms (cycle detection, topological waves) already real |
| Capacity planning | `packages/assessment-rules` (capacity rules) exposed by `risk-analysis` | Same input data as compatibility checks |
| Migration planning | `hyperv-migration` (V2V plans), `standalone-migration` (P2V plans) | Plan entities, queues and processors already exist |
| Orchestration engine | `packages/migration-engine` (library) used by both executors; project-level view in `migration-center` | A library, not a service: avoids a new network hop and distributed transactions |
| Execution workers | Bull processors in `hyperv-migration` / `standalone-migration` | Existing |
| Validation engine | `validation` (probe implementations) | Queue/entity scaffold exists; probes run through the WinRM/SSH clients |
| Rollback & recovery | `packages/migration-engine` (recovery steps) + executors | Recovery is plan-specific; it is tracked in the same step model |
| Reporting & monitoring | `reports`, `migration-center` dashboard, gateway websocket | Existing |

**Not used in this release:** `migration` (wave CRUD). Its wave state-machine pattern and idempotency/lock entities are ported into `packages/migration-engine` and are not called cross-service. Also not used: `planning` AI plan records (kept only for AI narrative), `packages/job-queue` and `packages/cache` (unwired; candidates for removal).

## ADR-003 — Internal service-to-service API via existing HMAC auth
**Status:** Proposed
**Context:** Services communicate only through the gateway today. There is no service-to-service client. `@pwt-ms/internal-auth` registers a global guard that only enforces on `@InternalRoute()` routes, and none exist. Executors need inventory and credentials owned by `migration-center`, and assessment needs inventory.
**Decision:**
- Add a small typed HTTP client in `packages/internal-auth` (`InternalServiceClient`) that signs requests with the existing HMAC.
- Expose internal-only routes under `/internal/*` decorated with `@InternalRoute()`. These routes are never proxied by the gateway: the gateway rejects `/proxy/<svc>/internal/*`.
- Do not read another service's tables directly, even though all services share one Postgres database.

**Consequences:** HMAC enforcement finally becomes real (it closes the "GAP-006" doc drift). The internal routes need integration tests.

## ADR-004 — Credential vault; plaintext secrets never in Redis or logs
**Status:** Proposed
**Context:** Hyper-V credentials currently arrive in request bodies and are written unencrypted into Bull job data in Redis, with no `removeOnComplete`. No encryption code exists anywhere in the repo.
**Decision:**
- `packages/credential-vault` provides AES-256-GCM envelope encryption. The master key comes from `PWT_MS_CREDENTIAL_MASTER_KEY` (32 bytes, base64) and is ready for a KMS or secret-manager swap. Each secret has its own data key, and the key version is stored for rotation.
- `migration-center` gets a `managed_credentials` table: id, name, kind (`winrm` / `ssh-password` / `ssh-key`), username, domain, ciphertext, key version, created by, and last used at.
- Registration APIs accept a secret once, store it, and return a `credentialId`.
- Jobs and plans carry only `credentialId`. Workers resolve it through `GET /internal/credentials/:id/secret`, and that call is audit-logged.
- Every queue sets `removeOnComplete`/`removeOnFail` limits.

**Consequences:** Secrets are never returned by public APIs. Rotating the master key requires a re-encryption script (M8).

## ADR-005 — Execution model: plan state machine, persisted steps, explicit resume
**Status:** Proposed
**Context:** Plan status transitions must be controlled by approval and the execution state machine. Bull retries re-run every step from scratch, and pause/rollback only change a status field.
**Decision:** `packages/migration-engine` defines:
- **Plan states:**
  - Main path: `draft → assessed → planned → dry-run-running → dry-run-passed | dry-run-failed → awaiting-approval → approved → executing → awaiting-cutover-confirmation → cutting-over → validating → completed`.
  - Side states: `failed`, `recovering`, `recovery-verified`, `recovery-failed`, `cancelled`.
  - The transition table is enforced in a DB transaction with a row lock (`SELECT … FOR UPDATE`).
- **Step records** (`migration_steps`): plan id, ordinal, kind, status, attempt, started/finished, checkpoint JSON, evidence JSON, error.
  - Each step is **idempotent by design**: it first inspects target state (for example "VM with this id already exists on the target"), then acts.
- **Workers run with Bull `attempts: 1`.** A failure leaves the plan `failed` at a specific step. An operator chooses *resume from step N* or *start recovery*. There are no blind automatic retries of infrastructure-changing steps. Read-only steps (discovery, probes) may still retry.
- **Approval** is a separate record (`plan_approvals`): approver, role, timestamp, plan hash. Approval is invalidated if the plan changes after approval.
- **`completed` requires post-validation evidence.** Job creation, VM registration or "no exception thrown" are not enough (ADR-009).

## ADR-006 — Hyper-V access over WinRM/PowerShell with least privilege
**Status:** Proposed
**Decision:**
- Reuse `WinRmClient` (packages/discovery-adapters). Required fixes:
  - Do not retry on 401/403.
  - Preserve typed errors (`auth` / `timeout` / `connection` / `remote-script`).
  - Support HTTPS on port 5986 with certificate verification by default.
  - Kerberos support is a later item. NTLM over HTTPS is the documented minimum for production.
- The documented least privilege is membership in the **Hyper-V Administrators** group on source and target hosts, plus remote management rights. Domain Admin is not required.
- **Correction (2026-12-14, lab findings L-4/L-5 in `TESTING_STATUS.md` §4.1):** Hyper-V Administrators plus Remote Management Users is **not** enough over WinRM.
  - The default WinRM RootSDDL grants the remote shell only to Administrators.
  - With a network logon token, Hyper-V and WMI/CIM deny a non-admin account.
  - **Supported for now:** a **domain** account in the local Administrators group of each host. Domain accounts are not filtered by remote UAC.
  - **Local accounts** additionally need `LocalAccountTokenFilterPolicy=1`, which weakens remote UAC. That is acceptable only in a lab.
  - A real least-privilege recipe (RootSDDL Read+Execute, WMI "Remote Enable" on the namespaces used, and Hyper-V authorization) is open as backlog M1-11 and needs a lab proof.
  - Domain Admin is still not required.
- PowerShell output is always `ConvertTo-Json -Depth n`, parsed with schema validation, and covered by recorded fixtures in tests.
- **NTLM needs MD4, which OpenSSL 3 no longer provides** (found in M0-08: `createHash('md4')` throws on Node 22/24, including the shipped `node:22-alpine` images). So NTLM WinRM fails today. The decision for M1-01 is a small, tested pure-JS MD4 used only for the NT hash in `ntlm.ts`. Enabling the OpenSSL legacy provider for the whole process is rejected, because it re-enables other weak algorithms everywhere. Kerberos stays the long-term option.

## ADR-007 — V2V strategies are distinct and chosen by preflight
**Status:** Proposed
**Decision:** There are three strategies, each a separate step sequence:
1. **Shared-nothing live migration** (`Move-VM -IncludeStorage`)
   - Prerequisites:
     - Both hosts are in the same or a trusted domain.
     - Live migration is enabled on both hosts (`Get-VMHost`).
     - The authentication type matches (CredSSP or Kerberos constrained delegation).
     - The processor is compatible (`Compare-VM` gives a clean report).
     - The target host's VM configuration version is greater than or equal to the source's.
2. **Export/import** (`Export-VM` → copy → `Import-VM -Copy -GenerateNewId:$false`).
   - The source VM must be off or saved, unless the host is 2012 R2+ and supports live export.
   - The source VM is never deleted.
3. **Controlled offline transfer:** shut down the guest (only with operator confirmation), copy the VHDX files, then create and register the VM on the target from the captured configuration.

The preflight runs `Compare-VM` and the capability checks. It offers only the strategies whose prerequisites pass, each with its evidence. The operator picks one, and the platform never silently falls back to another strategy.

## ADR-008 — P2V capture methods (OPEN — needs product owner decision)
**Status:** Proposed — open questions in `P2V_IMPLEMENTATION.md` §6
**Context:** "Do not modify the physical source" conflicts with most capture tools, which need at least a binary copied to the source or a reboot into boot media.
**Options:**
- **Windows online:**
  - Run Sysinternals Disk2vhd (VSS-based) on the source via WinRM, writing VHDX to an SMB share. Consistency is crash-consistent by default, and application-consistent only for VSS-aware applications whose writers report a stable state; the platform records writer status as evidence.
  - Footprint: a temporary executable and a VSS snapshot, both removed afterwards.
  - Disk2vhd's licence terms must be checked for MSP/commercial use.
- **Windows offline:** boot from WinPE or other media and image to a share. This needs downtime and operator action.
- **Linux online:** an LVM snapshot plus `dd`/`qemu-img` streamed over SSH to a staging host, which converts with `qemu-img convert -O vhdx`. This only works when LVM has free extents. Otherwise use a raw `dd` of a mounted filesystem, which is crash-consistent only.
- **Linux offline:** boot rescue media and `dd` to a share.
- **Third-party agent:** out of scope unless the product owner decides otherwise.

**Proposed default:** online capture with explicit consistency labelling (`crash-consistent` / `vss-application-consistent-verified` / `unknown`). The platform never powers off a source. Offline capture is a documented manual procedure that the platform tracks but does not drive.

## ADR-009 — Safety invariants (enforced in code, tested)
**Status:** Proposed
1. No code path deletes, powers off, or modifies the configuration of a **source** VM or physical server, with one exception: the V2V offline/export strategies may shut down a source *VM*, and only after typed operator confirmation. Physical sources are never powered off.
2. Every infrastructure-changing step requires an approved plan, and the approval's plan hash must match the current plan.
3. Cutover requires a second, explicit confirmation by a user with role `admin` or `engineer`, recorded in the audit log. Plan **approval** stays `admin`-only (ADR-011). An engineer may therefore confirm a cutover only on a plan an admin has approved, and the approver and the cutover confirmer are both recorded. *(Clarified 2026-11-12 after the M0-07 review flagged a conflict with ADR-011.)*
4. `completed` and `recovery-verified` require stored validation evidence.
5. Automated tests never call real hosts. Executors run against a `FakeHyperVHost` / `FakePhysicalHost` at the transport boundary. A CI guard fails if a test configures a non-fake transport.
6. Destructive PowerShell cmdlets (`Remove-VM`, `Remove-Item`, `Stop-Computer`, `Format-*`, `Clear-Disk`) are blocked by an allow-list in the executor's script runner unless the step explicitly declares them, and source-host targets are always blocked.

## ADR-010 — Fix gateway path mapping before any feature work
**Status:** Proposed
**Context:** `gateway.service.ts:88` strips `/proxy/<service>`, so `/proxy/validation/summary` reaches the validation service as `/summary`. Controllers are mounted at `/validation`, so proxied calls 404. The code was verified; it has not been run.
**Decision:** Every route a service exposes starts with the service name, and the gateway forwards `/proxy/<service>/<rest>` as `/<service>/<rest>` (it keeps the service segment).
- 18 of the 19 proxied services already mount their single controller at the service name (`@Controller('validation')` and so on), so they need no change.
- `migration-center` has the controllers `hyperv-inventory`, `migration-projects` and `standalone-inventory`. It gets `app.setGlobalPrefix('migration-center', { exclude: ['health', 'readiness', 'metrics'] })`, which matches what the frontend already calls (`/migration-center/hyperv-inventory`).
- `/health` and `/metrics` stay unprefixed because Docker healthchecks and Prometheus call them directly.

An e2e test calls one real route per service through the gateway. This is Milestone 0, because nothing in M1–M7 can be verified end to end without it.

## ADR-011 — Tenant isolation and RBAC (staged)
**Status:** Proposed
**Decision:**
- **M0:** apply `@Roles` to every mutating endpoint. `viewer` is read-only, `engineer` can plan/execute and confirm the cutover of an admin-approved plan (ADR-009 §3), and `admin` can do everything, including approve, delete and manage credentials.
- **Manual terminal-state endpoints:** The standalone, migration-center, and validation result endpoints were removed under M4-11; execution and validation results now use worker/state-machine paths.
- **M8:**
  - Add a `tenantId` (MSP customer) to projects, inventory and credentials.
  - Set it from a Keycloak group or attribute claim.
  - Enforce it in a shared TypeORM subscriber/repository wrapper.
  - Add negative tests for cross-tenant access.

The local `PATCH /auth/users/:id/role` has no effect, because `RolesGuard` reads JWT roles. It is replaced by Keycloak admin API role assignment.

## ADR-012 — Inventory identity is stable
**Status:** Proposed
**Context:** Hyper-V sync deletes and re-creates every VM row, so VM UUIDs change on every sync and break `vmIds` stored in plans. IDs are also synthetic (`host-Date.now()`).
**Decision:** Hyper-V VMs are keyed by `(hostId, hyperVVmId)` with a unique index and upserted. Hosts are keyed by `(projectId, fqdn)` with a unique index. VMs that disappear are marked `missing` rather than deleted. Plans reference inventory ids and snapshot the relevant inventory into the plan at approval time.

## ADR-013 — SSH host key pinning for Linux inventory (trust on first use)
**Status:** Accepted (Lead Architect, 2026-11-19, M2)
**Context:** Linux servers are inventoried over SSH with a stored password or key. Without host key checks, anyone who can redirect the address (DNS, ARP) receives the credential.
**Decision:**
- The first successful `test-connection` or discovery stores the server's host key fingerprint (`SHA256:<base64>`) in `standalone_servers.sshHostKeySha256`. This is trust on first use, and it is audited as `physical.server.host-key-pinned`.
- Every later connection verifies the key in the ssh2 `hostVerifier`, before authentication. A mismatch aborts before any credential is sent. It produces `host-key-mismatch`, is never retried, and is skipped by scheduled re-sync.
- Only an admin can clear the pin (`PATCH {resetHostKey:true}`), which is audited as `physical.server.host-key-reset`. The next connection pins again.
- Operators who want to avoid TOFU can enter the expected fingerprint at registration (M7 follow-up).
**Consequences:** a legitimate host key rotation needs an admin action. That is intended.
