# Implementation Plan — Hyper-V V2V + P2V Release

Owner: Agent 1 (Lead Architect). Status: **Draft, awaiting product-owner review**.
Related: [Backlog](IMPLEMENTATION_BACKLOG.md) · [Decisions](ARCHITECTURE_DECISIONS.md) · [Status](IMPLEMENTATION_STATUS.md) · [V2V](V2V_IMPLEMENTATION.md) · [P2V](P2V_IMPLEMENTATION.md) · [Testing](TESTING_STATUS.md) · [Production readiness](PRODUCTION_READINESS.md)

## 1. Goal and scope
- **Goal:** migrate workloads (1) Hyper-V → Hyper-V and (2) physical Windows/Linux servers → Hyper-V, with real discovery, evidence-based assessment, approved and verifiable execution, and recovery.
- **Out of scope for this release:** VMware, Azure, AWS and other providers (ADR-001). The design must stay extensible to them.

## 2. Target architecture (on existing services)

```
                 Browser (Next.js)                      Keycloak (roles: admin/engineer/viewer)
                       │  /proxy/<svc>/...                   │ JWT
                       ▼                                     ▼
                 gateway :3100 ── JWT + HMAC sign ──► services (public routes)
                                                     │
 ┌───────────────────────────────┬───────────────────┼───────────────────────────┬──────────────────────┐
 │ migration-center :3119        │ risk-analysis     │ hyperv-migration :3113    │ standalone-migration │
 │  hyperv-inventory  (M1)       │  assessment (M3)  │  V2V planner + executor   │  :3114 P2V planner + │
 │  standalone-inventory (M2)    │  ▲ assessment-    │  (M4)                     │  executor (M5)       │
 │  credentials vault (M0)       │  │ rules pkg      │  uses migration-engine pkg│  uses migration-     │
 │  projects / overview          │                   │                           │  engine pkg          │
 │  /internal/inventory/*        │◄──── internal HMAC API (ADR-003) ─────────────┤                      │
 │  /internal/credentials/*      │                   │                           │                      │
 └───────────────────────────────┘                   └───────────────────────────┴──────────────────────┘
          │ WinRM/SSH (read-only discovery)                   │ WinRM (Hyper-V cmdlets)    │ WinRM/SSH capture
          ▼                                                   ▼                            ▼
   Hyper-V hosts, physical servers                     source/target Hyper-V hosts   physical source, staging host
                                                     validation :3115 — probes (M6), called by executors via internal API
```

**Shared packages:**

| Package | Status | Contents |
|---|---|---|
| `discovery-adapters` | existing | WinRM client, Hyper-V, Windows and Linux inventory providers |
| `credential-vault` | new | Encryption for stored credentials |
| `assessment-rules` | new | Pure assessment rules |
| `migration-engine` | new | State machine, steps, approvals, safe script runner |
| `internal-auth` | existing | Gets the internal service client |

Three new packages and no new services: the justification is in ADR-002.

## 3. Execution order and gates
Order as requested, preceded by **M0 Foundations**. M0 is the minimum that makes M1's acceptance criteria verifiable: gateway routing, credential vault, internal API, roles, audit and test fakes.

| Phase | Milestone | Parallel work allowed | Exit gate (Lead Architect review) |
|---|---|---|---|
| 0 | M0 Foundations | M0-01/02 (A1) ∥ M0-03 (A9) ∥ M0-06 (A9 after M0-03) ∥ M0-08 (A10) | e2e through gateway green; no secret in Redis; viewer 403 on mutations |
| 1 | M1 Hyper-V discovery | adapter (A2) ∥ DB schema (A8) ∥ UI skeleton (A7, after API contract frozen) | Lab run against real host recorded in `TESTING_STATUS.md` |
| 2 | M2 Physical discovery | Windows provider ∥ Linux provider (both A3, separate files) ∥ DB (A8) | Lab run Windows + Linux |
| 3 | M3 Assessment | rules per domain (A1 owns interface; A2/A3 contribute rules in separate files) | Every rule has evidence/explanation/action tests |
| 4 | Shared engine (M4-01/02) | – (single owner A4) | Transition table fully tested |
| 5 | M4 V2V | strategies in separate files (A5) | Lab: each offered strategy executed once on test VMs |
| 6 | M5 P2V | **blocked on ADR-008 decision**; Windows ∥ Linux sub-workflows (A6) | Lab run per OS family |
| 7 | M6 Validation & recovery | probes (A4/A10) | Recovery drill evidence |
| 8 | M7 Frontend integration | per screen (A7) | Flows on real data |
| 9 | Reporting & monitoring | – | Reports from real runs |
| 10 | M8 Hardening | tenant (A9/A8) ∥ ops (A4) ∥ backups (A9) | Production readiness checklist complete |

**Rules:**
- Agents work only in their owned paths (see `.claude/agents/*.md`).
- A change to a shared contract (types, packages, DB schema) goes through A1 or A8 review before dependents start.
- A milestone is `done` only with its exit-gate evidence.

## 4. API contracts (M0/M1; frozen at M1 start, extended per milestone)
All public routes go through the gateway as `/proxy<path>`, where every path starts with the service name (ADR-010). Roles are in brackets.

**migration-center: credentials** (`/migration-center/credentials`)
- `POST /` [admin] `{name, kind: winrm|ssh-password|ssh-key, username, domain?, secret, passphrase?}` → `{id, name, kind, username, domain, createdAt}`. The secret is never returned.
- `GET /` [engineer] lists credentials without secrets.
- `DELETE /:id` [admin] → 409 if a host still references the credential.
- `GET /internal/credentials/:id/secret` (internal HMAC only, audited) → decrypted secret.

**migration-center: Hyper-V hosts** (`/migration-center/hyperv-inventory`)
- `POST /hosts` [engineer] `{migrationProjectId, address, role: source|target|both, credentialId, winrmScheme: https|http, winrmPort, verifyCert}` → 201 with the host, `connectionStatus: unknown`. `PATCH /hosts/:id` accepts the same fields except `migrationProjectId`, which cannot be changed.
- `POST /hosts/:id/test-connection` [engineer] → `{ok, errorType?: auth|timeout|connection|hyperv-role-missing|remote-script, message?}`.
- `POST /hosts/:id/discover` [engineer] → `{runId}` (queued).
- `GET /hosts?migrationProjectId=` · `GET /hosts/:id` · `PATCH /hosts/:id` [engineer] · `DELETE /hosts/:id` [admin]. Delete only removes the inventory record, never anything on the host.
- `GET /hosts/:id/runs` · `GET /runs/:runId` → run with outcome, error and timings.
- `GET /vms?hostId=|migrationProjectId=` · `GET /vms/:id` (disks, NICs, firmware, run id) · `GET /hosts/:id/switches`.
- `GET /internal/inventory/hyperv/vms/:id`, `GET /internal/inventory/hyperv/hosts/:id` (internal) return a snapshot for planners.

M2 mirrors this under `/migration-center/standalone-inventory/servers`.

## 4a. M1 data contract (frozen 2026-11-18, Lead Architect)

### Adapter output
`HyperVDiscoveryResultV1` in `packages/types/src/index.ts` (schemaVersion 1).
- `HyperVAdapter` returns it, plus typed errors with `DiscoveryErrorType`, and has an injectable WinRM client factory.
- Values that could not be read are `null`. They are never defaults such as `1` or `true`. Non-fatal problems go into `warnings` and make the run `partial`.

### Database (migration-center, camelCase columns as in the existing entities)

**`hyperv_hosts`: changes**
- **Registration columns:**
  - `address` varchar(255) NOT NULL: what the user registered and what is connected to. Backfilled from `fqdn`, falling back to `hostname`.
  - `role` varchar(16) NOT NULL, default `'source'`, CHECK in (`source`, `target`, `both`).
  - `credentialId` uuid NULL, FK → `managed_credentials(id)` ON DELETE RESTRICT. Credentials-service delete must also register a reference checker so it returns 409, not a DB error.
  - `winrmScheme` varchar(5) NOT NULL, default `'https'`.
  - `winrmPort` int NOT NULL, default 5986.
  - `verifyCert` bool NOT NULL, default true.
- **Status columns:**
  - `connectionStatus` varchar(32) NOT NULL, default `'unknown'` (values per `HyperVConnectionStatus`).
  - `lastAttemptAt`, `lastSuccessAt`: timestamptz NULL.
  - `lastErrorType` varchar(32) NULL; `lastErrorMessage` text NULL. The message is sanitised: no credentials and no full script text.
  - `lastRunId` uuid NULL.
  - `capabilities` jsonb NOT NULL, default `'{}'` (`HyperVHostCapabilities`).
- **Nullability:** discovered columns (`hostname`, `ipAddress`, `osVersion`, `osBuild`, `cpuModel`, `hypervVersion`, and the numeric CPU/RAM fields) become NULLable, because a registered host has no inventory yet. `storagePools` keeps its name but holds `HyperVHostStorageLocation[]`.
- **Removed:** `virtualSwitches` (jsonb), replaced by the new `hyperv_switches` table. `down()` re-adds it empty.
- **Unique:** `UQ_hyperv_hosts_project_address` on (`migrationProjectId`, lower(`address`)). If existing duplicates exist, the migration keeps the newest row and deletes the others, and logs this. That is acceptable because inventory can be rediscovered.

**`hyperv_switches`: new**
- `id` uuid PK
- `hostId` uuid NOT NULL, FK → `hyperv_hosts` ON DELETE CASCADE
- `name`, `switchType`, `netAdapterDescription` NULL, `allowManagementOs` NULL, `bandwidthReservationMode` NULL
- `lastRunId` uuid NULL
- UNIQUE (`hostId`, `name`)

**`hyperv_vms`: changes**
- UNIQUE `UQ_hyperv_vms_host_vmid` on (`hostId`, `vmId`). The migration deletes duplicates first, keeping the newest.
- New columns:
  - `presence` varchar(16) NOT NULL, default `'present'`, CHECK in (`present`, `missing`)
  - `lastSeenAt` timestamptz NULL; `lastRunId` uuid NULL
  - `firmware` jsonb NOT NULL, default `'{}'` (`HyperVVmFirmwareV1`)
  - `configurationVersion` NULL, `processorCompatibilityMode` bool NULL, `dynamicMemoryEnabled` bool NULL, `memoryStartupGb` decimal NULL, `isClustered` bool NULL, `guestOsName` NULL
  - The `memoryDynamicMin`/`Max` columns keep their names and map to `memoryMinimumGb`/`memoryMaximumGb`.
- **Removed:** `virtualDisks` and `networkAdapters` (jsonb), replaced by the child tables. `down()` re-adds them empty.

**`hyperv_vm_disks`: new**
- `id` uuid PK; `vmId` uuid NOT NULL, FK → `hyperv_vms(id)` ON DELETE CASCADE
- All `HyperVVmDiskInventoryV1` fields

**`hyperv_vm_nics`: new**
- `id` uuid PK; `vmId` FK CASCADE
- All `HyperVVmNicInventoryV1` fields; `ipAddresses` jsonb

**`hyperv_discovery_runs`: new**
- `id` uuid PK; `migrationProjectId` uuid; `hostId` uuid NOT NULL, FK CASCADE
- `trigger` CHECK (`manual`, `scheduled`, `test-connection`); `status` CHECK (`queued`, `running`, `succeeded`, `partial`, `failed`)
- `actorId` varchar(256) NULL (JWT sub, or `system:scheduler`)
- `queuedAt`, `startedAt`, `finishedAt`
- `errorType` NULL, `errorMessage` text NULL
- `scriptVersion` NULL, `schemaVersion` int NULL, `rawOutputSha256` char(64) NULL
- `vmCount` int NULL, `warnings` jsonb NOT NULL, default `'[]'`
- Indexes on (`hostId`, `queuedAt` DESC) and `status`

### Contract amendments (2026-11-18, after phase A)
- `HyperVVMState` and `HyperVReplicationState` get `'unknown'`. Unmapped values become `unknown` with a warning, never `stopped` or `not-replicating`.
- `checkpointCount` is `number | null`: `null`, with a warning, when Get-VMSnapshot fails.
- Controllers other than IDE/SCSI (for example PMEM) are left out, with a disk warning.
- `hyperv_vms.checkpointCount` becomes NULLable.
- `hyperv_hosts.discoveredAt` becomes NULLable with no default. It is set only by a successful discovery, so a host that is only registered shows no discovery time.
- Discovery defaults to WinRM over https:5986 with certificate verification. NTLM over http additionally needs `AllowUnencrypted` on the host, because message sealing is not implemented. HTTPS is the supported path.

### Response decisions (2026-11-19, answering the frontend's contract questions)
- `POST /hosts/:id/discover` returns **202** `{runId}`. `DELETE /hosts/:id` returns **204** with no body.
- `test-connection` may return any `DiscoveryErrorType` (all 7 values).
- **`GET /vms` list items** carry `diskCount` and `totalDiskVirtualGb`. `totalDiskVirtualGb` is `null` as soon as any disk size is unknown. The list items do not include `disks[]`; `GET /vms/:id` includes `disks[]`, `nics[]` and `firmware`.
- **Host records** carry `vmCount` (present VMs only) and `runningVmCount`, both computed from `hyperv_vms`. The legacy `totalVMs` and `runningVMs` columns are not used.
- **`GET /credentials?migrationProjectId=X`** returns that project's credentials plus global ones (`migrationProjectId` null).
- **`clusterName: null`** means the host is not clustered. If the cluster name could not be read, a host warning is recorded.
- **M1 follow-ups:** server-side VM filters and pagination are in M7; shared response DTO types in `@pwt-ms/types` are backlog M1-09; `AllExceptionsFilter` must pass validation details through, backlog M1-10.

### Sync semantics (ADR-012)
- One transaction per successful host discovery:
  - Update the host's inventory columns and capabilities.
  - Upsert switches by (`hostId`, `name`); delete switches that no longer exist.
  - Upsert VMs by (`hostId`, `vmId`), set `presence='present'`, `lastSeenAt` and `lastRunId`.
  - Replace that VM's disk and NIC rows.
  - VMs of this host not in the result get `presence='missing'`. They are never deleted.
- **On failure:** inventory stays unchanged. Only the run row and the host's `connectionStatus`/`lastError*` columns are updated.
- **Error mapping:**

  | `errorType` | `connectionStatus` |
  |---|---|
  | `auth` | `auth-failed` |
  | `timeout` | `timeout` |
  | `connection` | `unreachable` |
  | `hyperv-role-missing` | `hyperv-role-missing` |
  | anything else | `error` |

### API additions (to §4)
- `GET /migration-center/hyperv-inventory/hosts/:id/switches`
- `GET /migration-center/hyperv-inventory/vms/:id` returns the VM with `disks[]`, `nics[]`, `firmware` and `lastRunId`. The `GET /vms` list supports `?presence=present|missing|all`, default `present`.
- `POST /hosts/:id/test-connection` runs synchronously (timeout 30 s). It records a run with `trigger='test-connection'` and updates `connectionStatus`.
- `POST /hosts/:id/discover` returns `{runId}` with status `queued`. Bull job data is `{runId, hostId, tenantId}` only (`tenantId` is non-secret routing data, added with tenant scoping and recorded at the M3-03 integration run on 2026-12-17). Host settings and `credentialId` are read from the DB in the worker.
- **Legacy routes:** `POST /discover` and `POST /discover/sync` are kept for one release as wrappers that register the host if needed and then discover. They are documented as deprecated.
- **Scheduled re-sync:**
  - Env `PWT_MS_HYPERV_RESYNC_CRON` (default off).
  - A repeatable Bull job enqueues a discovery for every host whose `connectionStatus` is not `auth-failed`. Auth-failed hosts are skipped to avoid account lockout. M3–M6 contracts are defined in `V2V_IMPLEMENTATION.md` and `P2V_IMPLEMENTATION.md` before their milestones start.

## 4b. M2 data contract (frozen 2026-11-19, Lead Architect)

Same rules as §4a: values that could not be read are `null`, never defaults. Non-fatal gaps are recorded in `warnings` and make the run `partial`. Discovery never changes the source (ADR-009).

### Adapter output
`PhysicalDiscoveryResultV1` in `packages/types/src/index.ts` (schemaVersion 1). It holds:
- OS, hardware and firmware (boot mode, Secure Boot, TPM)
- disks with partitions and a **stable disk `key`**, plus volumes (BitLocker/LUKS)
- LVM, software RAID and storage controllers
- NICs and services
- Windows roles/features
- Linux Hyper-V guest modules
- a utilisation sample
- `collectedAs` (user, elevated) and `warnings` (`section`, `ref`, `reason`, `message`)

New error types: `host-key-mismatch` and `unsupported-os` (classes in `packages/discovery-adapters/src/errors.ts`).

| Adapter | File | Transport | Notes |
|---|---|---|---|
| `WindowsInventoryAdapter` | `adapters/windows-inventory.adapter.ts` | M1 `WinRmClient` (injectable factory), `-EncodedCommand` | Read-only CIM/Storage cmdlets. Windows < 6.2 (2012) → `unsupported-os`. Missing admin rights → warnings, not failure. Script version `windows-inventory/<date>.<n>` |
| `LinuxInventoryAdapter` | `adapters/linux-inventory.adapter.ts` | `ssh2` (injectable client factory) | `LC_ALL=C`, read-only commands only. Optional `useSudo`: `sudo -n` (never prompts, never sends a password) only for an allow-list (`dmidecode`, `lvs`/`vgs`/`pvs`, `mdadm --detail`, `cryptsetup status`). A refused `sudo -n` → `insufficient-privileges` warning. `uname -s` ≠ Linux → `unsupported-os`. Host key pinning per ADR-013 |

Both call `resolveAllowedTarget()` (`src/target-policy.ts`) before connecting. Both offer `discover()` and `testConnection()` → `{hostname, osName, elevated, hostKeyFingerprint (linux)}`. The legacy `ssh.adapter.ts`/`wmi.adapter.ts` are not used by M2 (only the M0 fake tests use them); they are deprecated and removed in M8.

**Target policy (M2-05):** private ranges are allowed. Refused: loopback, unspecified, link-local (including 169.254.169.254), multicast, broadcast and `localhost`, checked syntactically at registration (400) and again on every connect after DNS resolution (any forbidden resolved address → `connection` error). `PWT_MS_INVENTORY_ALLOW_LOOPBACK=true` is for development only. Hyper-V hosts get the same check in M2-08.

### Discovery-time findings (M2-04)
- New package `packages/assessment-rules` (ADR-002). The interface `PhysicalRule {id, version, appliesTo:'physical', evaluate(inv) → AssessmentFindingV1[]}` and the runner `evaluatePhysical()` belong to A1. Rules live in `src/rules/physical/**` (A3).
- Each finding has `result` (`warn`, `fail` or `unknown`; pass is implicit), `severity`, `explanation`, `evidence` (the exact facts used) and `correctiveActions`.

| Rule id | Condition | Result / severity |
|---|---|---|
| `physical.disk.dynamic` | any `isDynamic` disk | fail / blocker |
| `physical.disk.san-boot` | boot/system disk `isRemote` | fail / blocker |
| `physical.raid.software` | mdadm array or dynamic mirror/RAID-5 | warn / warning ("manual") |
| `physical.volume.encrypted` | BitLocker on / LUKS | warn / warning (operator suspends/unlocks; the platform never does) |
| `physical.disk.mbr-over-2tib` | MBR disk > 2 TiB | warn / warning |
| `physical.boot.gen1-ide-limit` | BIOS boot disk > 2040 GiB (Gen 1 boots from IDE) | fail / blocker |
| `physical.os.supported` | OS outside the Hyper-V supported guest list in the rule file | fail / blocker; unknown distro → unknown |
| `physical.already-virtual` | `isVirtual` | warn / warning (Hyper-V source → use V2V) |
| `physical.linux.hv-drivers` | `hv_vmbus`/`hv_storvsc`/`hv_netvsc` not available | fail / blocker; not collected → unknown |
| `physical.inventory.incomplete` | disks/volumes/firmware gaps from missing privileges | unknown / warning |

Findings are recomputed after every successful or partial discovery and stored on the server row.

### Database (migration-center, migration `AddPhysicalRegistrationAndInventory`)

**`standalone_servers`: changes**
- **Registration columns:**
  - `address` varchar(255) NOT NULL, backfilled from `fqdn`, then `hostname`.
  - `osFamily` varchar(16) NULL, CHECK in (`windows`, `linux`); backfilled from `osType` when it is one of these. Discovery refuses rows with NULL `osFamily` (409).
  - `credentialId` uuid NULL, FK → `managed_credentials` ON DELETE RESTRICT, plus a credential reference checker (409, as in M1).
  - `port` int NULL (NULL = family default: 5986 WinRM https / 5985 http / 22 SSH).
  - `winrmScheme` varchar(5) NOT NULL, default `'https'`.
  - `verifyCert` bool NOT NULL, default true.
  - `useSudo` bool NOT NULL, default false.
  - `sshHostKeySha256` varchar(128) NULL.
- **Status columns** (as in M1):
  - `connectionStatus` varchar(32) NOT NULL, default `'unknown'` (`PhysicalConnectionStatus`)
  - `lastAttemptAt`, `lastSuccessAt`, `lastErrorType`, `lastErrorMessage`, `lastRunId`
- **Inventory columns:**
  - `inventory` jsonb NULL: the latest `PhysicalDiscoveryResultV1`.
  - Summary columns, all NULL: `bootMode`, `secureBootEnabled`, `tpmPresent`, `tpmVersion`, `manufacturer`, `model`, `serialNumber`, `isVirtual`, `virtualPlatform`, `architecture`, `kernelVersion`, `hasLvm`, `hasSoftwareRaid`, `hasDynamicDisks`, `bootDiskPartitionStyle`.
  - `findings` jsonb NOT NULL, default `'[]'`; `findingsRulesVersion` text NULL; `findingsEvaluatedAt` timestamptz NULL; `blockerCount` int NOT NULL, default 0.
- **Nullability:**
  - Become nullable, keeping existing values: `hostname`, `osName`, `osVersion`, `cpuModel`; `cpuCores`, `cpuLogicalProcessors`, `totalRamGb` and `totalDiskGb` also lose their defaults.
  - `domainJoined` becomes nullable.
  - `discoveredAt` becomes nullable with no default.
- **Identity:** `UQ_standalone_servers_project_address` on (`migrationProjectId`, lower(`address`)). Duplicates are removed keeping the newest row, as in M1. *(Amends backlog M2-03, which said `(projectId, hostname)`: the hostname is discovered, while the address is what the user registers.)*
- The legacy jsonb columns (`disks`, `networkInterfaces`, `runningServices`, ...) stay for manually upserted servers. Discovery does not write them.

**`standalone_discovery_runs`: new.** Same shape as `hyperv_discovery_runs`:
- `serverId` FK → `standalone_servers` ON DELETE CASCADE.
- `migrationProjectId` uses the same type as `standalone_servers.migrationProjectId` (varchar, which avoids the M1 non-UUID risk).
- Additional columns: `diskCount` int NULL, `findingsCount` int NULL, `blockerCount` int NULL.
- Same CHECKs and indexes.

### Sync semantics
- **On a successful or partial discovery,** one transaction:
  - Writes `inventory`, the summary columns and `findings`.
  - Writes the legacy scalars: `hostname`, `fqdn`, `osName`, `osVersion`, `osBuild`, `osType` (= `osFamily`), `cpuModel`, `cpuCores`, `cpuLogicalProcessors`, `totalRamGb` (= memory / 2³⁰), `totalDiskGb` (sum of disks; NULL if any size is unknown), `ipAddresses`, `macAddresses` (from NICs), `domain`, `domainJoined`, `discoveredAt`.
  - Updates the run row and the status columns.
- **On failure:** the inventory is unchanged. Only the run row and the status columns change.
- **Error mapping:**

  | `errorType` | `connectionStatus` |
  |---|---|
  | `auth` | `auth-failed` |
  | `timeout` | `timeout` |
  | `connection` | `unreachable` |
  | `host-key-mismatch` | `host-key-mismatch` |
  | `unsupported-os` | `unsupported-os` |
  | anything else | `error` |

- **Scheduled re-sync:** `PWT_MS_PHYSICAL_RESYNC_CRON` (default off). It skips `auth-failed` and `host-key-mismatch` servers.

### API (`/migration-center/standalone-inventory`)

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `servers` | admin, engineer | `{migrationProjectId, address, osFamily, credentialId, port?, winrmScheme?, verifyCert?, useSudo?}` → 201. 400 if the credential kind does not match the family (windows → `winrm`; linux → `ssh-password`/`ssh-key`) or the address fails the target policy. 409 on duplicate address |
| GET | `servers?migrationProjectId=&osFamily=` | any | List view: summary columns, `connectionStatus`, `blockerCount`, finding counts by severity |
| GET | `servers/:id` | any | Adds `inventory`, `findings` and `lastRunId` |
| PATCH | `servers/:id` | admin, engineer | `address`, `port`, `credentialId`, `winrmScheme`, `verifyCert`, `useSudo`. `resetHostKey: true` is **admin only** and audited |
| DELETE | `servers/:id` | admin | 204 |
| POST | `servers/:id/test-connection` | admin, engineer | Synchronous (30 s); records a `test-connection` run. Linux: pins the host key on first success (TOFU, audited) |
| POST | `servers/:id/discover` | admin, engineer | 202 `{runId}`. Bull queue `physical-discovery`, job data `{runId, serverId, tenantId}` only (see §4a), `removeOnComplete`/`removeOnFail` as M0-05 |
| GET | `servers/:id/runs`, `runs/:runId` | any | Run history |
| GET | `internal/inventory/physical/servers/:id` | `@InternalRoute()` | For M5 |

- The legacy routes (`POST /`, `GET /`, `GET summary`, `GET /:id`, `DELETE /:id`) are kept for one release and marked deprecated. Static `servers`/`runs` routes are declared before `/:id`.
- **Audit events:**
  - `physical.server.create`, `.update`, `.delete`
  - `.test-connection`, `.host-key-pinned`, `.host-key-reset`
  - `physical.discovery.start`, `.finish`

### Contract amendments and decisions (2026-11-30, M2 gate)
- **Run status:** `partial` only when at least one warning has a reason other than `not-applicable`; otherwise `succeeded`.
- **Unknown findings** have severity `warning`. `blockerCount` therefore counts confirmed failures only.
- **`PATCH servers/:id` accepts `osFamily` only while the stored value is NULL** (legacy rows):
  - Changing an already-set family → 400 (re-register instead).
  - The credential kind is checked against the new family.
  - `osType` follows `osFamily`.
- **Responses:**
  - `test-connection` returns `{ok, runId, connectionStatus, hostname, osName, elevated, hostKeyFingerprint, hostKeyPinned}` on success.
  - On failure it returns `{ok:false, runId, connectionStatus, errorType, message, hostKeyFingerprint?}`; the observed key is included on a mismatch.
  - `PATCH` accepts `port: null`, meaning the family default.
  - Runs carry `serverId` and `PhysicalDiscoveryWarning[]`.
- **Normalisation:** MACs are upper-case and colon-separated (`AA:BB:CC:DD:EE:FF`). IPv6 link-local addresses are dropped. A Windows workgroup is reported as `domain: null`. Windows `kernelVersion` holds the NT version.
- **`resetHostKey`:** admin-only, enforced in the service from `realm_access.roles`, the same source the global `RolesGuard` uses. It returns 400 for Windows servers.
- **Dev-only target switch:** `PWT_MS_INVENTORY_ALLOW_LOOPBACK` is documented in `.env.example` and `DEPLOYMENT.md`.

## 5. Definition of done (every item)
1. Analyse existing code first and reuse existing patterns.
2. API contract documented here or in the V2V/P2V docs.
3. Database migration with up and down, plus a migration test.
4. Backend implementation with unit tests, using fakes at the transport boundary (ADR-009).
5. Integration test against Postgres/Redis where persistence or queues are involved.
6. Frontend wired to real endpoints (from M7, or as the backlog item says).
7. Limitations documented in the milestone doc.
8. Acceptance criteria ticked with evidence in `IMPLEMENTATION_STATUS.md`.

**Never** mark a migration complete because a job was created, a VM registered, or no error was thrown.

## 6. Open decisions for the product owner
1. **ADR-008** P2V capture method, including Disk2vhd licence and footprint on the source, plus where the staging/conversion host runs (it blocks M5).
2. Lab availability: at least two Hyper-V hosts (2019/2022, ideally the same domain), one Windows and one Linux physical or physical-like test server, and an SMB staging share. It blocks every lab-evidence gate.
3. Whether out-of-scope modules (cloud, VMware, AD, DNS…) stay visible in the UI or go behind a feature flag (M7-06).
4. Tenant model: is one deployment per MSP customer acceptable for the first release, so that M8-01 can move later?
