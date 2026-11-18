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
- `POST /hosts` [engineer] `{migrationProjectId, fqdn, role: source|target|both, credentialId, winrmScheme: https|http, winrmPort, verifyCert}` → host with `connectionStatus: unknown`.
- `POST /hosts/:id/test-connection` [engineer] → `{ok, errorType?: auth|timeout|connection|hyperv-role-missing|remote-script, message?}`.
- `POST /hosts/:id/discover` [engineer] → `{runId}` (queued).
- `GET /hosts?migrationProjectId=` · `GET /hosts/:id` · `PATCH /hosts/:id` [engineer] · `DELETE /hosts/:id` [admin]. Delete only removes the inventory record, never anything on the host.
- `GET /hosts/:id/runs` · `GET /runs/:runId` → run with outcome, error and timings.
- `GET /vms?hostId=|migrationProjectId=` · `GET /vms/:id` (disks, NICs, firmware, run id) · `GET /hosts/:id/switches`.
- `GET /internal/inventory/hyperv/vms/:id`, `GET /internal/inventory/hyperv/hosts/:id` (internal) return a snapshot for planners.

M2 mirrors this under `/migration-center/standalone-inventory/servers`. M3–M6 contracts are defined in `V2V_IMPLEMENTATION.md` and `P2V_IMPLEMENTATION.md` before their milestones start.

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
