# Implementation Status

Owner: Agent 1 (Lead Architect). Updated: 2026-11-10.

## 1. Baseline (repository analysis 2026-11-10, read-only, four parallel analyses + architect verification)

| Area | Real today | Simulated / missing | Key evidence |
|---|---|---|---|
| Gateway routing | JWT, HMAC signing, proxy | Strips `/proxy/<svc>` → upstream path loses controller prefix → proxied calls 404 (code-verified, not run) | `gateway.service.ts:88` |
| Hyper-V discovery | Real WinRM (NTLM) + 5 PowerShell inventories (host, switches, CSV storage, VMs, cluster) persisted in migration-center | Local storage capacity bug; no firmware/SecureBoot/TPM; disk size = file length; guest OS wrong; VM ids regenerate on every sync; no host registration, run history, auth status; 401 retried 3× | `hyperv.adapter.ts`, `winrm-client.ts:160-176`, `hyperv-inventory.service.ts` |
| Physical discovery | `standalone_servers` entity (rich), manual upsert API | No working collector: SSH adapter = `uname` + 1 IP; "WMI" adapter runs over SSH; nothing calls them; scan job throws | `ssh.adapter.ts`, `wmi.adapter.ts`, `scan.processor.ts` |
| Credentials | – | None stored; plaintext passwords in Bull job data in Redis, never removed | `hyperv-inventory.service.ts:27` |
| Assessment | Dependency graph algorithms (real) | Risk = AI text + keyword score; no compatibility checks | `risk-analysis.service.ts:66-84` |
| Orchestration | Wave state machine in `migration` (unused for Hyper-V) | No approvals, dry-run, checkpoints-resume, cutover; free-form plan statuses | `migration.service.ts:14-22`, `standalone-migration.service.ts:82` |
| V2V execution | Plan entity, queue | Execute/post-validate throw "not implemented" (since `ecd04fd`) | `hyperv-migration.processor.ts` |
| P2V execution | Plan entity, queue | Snapshot/transfer/validate throw "not implemented"; rollback plan "restore snapshot on source" conflicts with safety rules | `standalone-migration.processor.ts`, `.service.ts:121` |
| Validation | Queue/entity scaffold | No probes; results `skipped` (since `ecd04fd`) | `validation.processor.ts` |
| Frontend | Pages use real API client | Route/payload mismatches (projects, inventory, discover payloads, executions); no V2V/P2V plan UI; dashboard placeholders; socket never fed | `migration-center/**/page.tsx`, `migration-center.gateway.ts` |
| Security | JWT + global RolesGuard; seed users removed from prod (`ba90eb3`) | `@Roles` on few endpoints; no tenant; no audit; internal HMAC never enforced; local role change ineffective | `auth-guard`, `internal-auth` |
| Tests | ~100 unit spec files, mocked repos | No adapter/WinRM tests; no integration tests for migration-center/hyperv/standalone; 4 frontend tests not in CI coverage | `packages/discovery-adapters/test` |

## 2. Milestone status

| Milestone | Status | Gate evidence |
|---|---|---|
| Planning (this document set) | done | Approved by the product owner 2026-11-12; open decisions in `IMPLEMENTATION_PLAN.md` §6 remain (ADR-008 blocks M5) |
| M0 Foundations | **conditionally passed** (see §2a) | Code complete and unit-verified; Docker-stack checks deferred to M0-10 |
| M1 Hyper-V discovery | todo | – |
| M2 Physical discovery | todo | – |
| M3 Assessment | todo | – |
| M4 Engine + V2V | todo | – |
| M5 P2V | blocked (ADR-008) | – |
| M6 Validation & recovery | todo | – |
| M7 Frontend | todo | – |
| M8 Production readiness | todo | – |

## 2a. M0 gate review (Lead Architect, 2026-11-12)
**Verdict: conditionally passed.** M1 may start. M0 counts as `done` only when M0-10 (Docker-stack verification) is green.

**Independent re-run by the architect** (not the agents' numbers). Every package below passed both jest and `tsc --noEmit`:

| Package | jest |
|---|---|
| credential-vault | 29/29 |
| audit | 22/22 |
| internal-auth | 63/63 |
| auth-guard | 33/33 |
| discovery-adapters | 178/178 |
| gateway | 97/97 |
| migration-center | 199/199 |
| discovery | 80/80 |
| hyperv-migration | 51/51 |
| standalone-migration | 81/81 |
| validation | 58/58 |
| risk-analysis | 35/35 |
| dependency | 22/22 |
| planning | 55/55 |
| **Total** | **1003 tests** |

`scripts/validate-migrations.mjs` OK. `test/setup/check-guard-wiring.js` OK.

| Item | Result | Note |
|---|---|---|
| M0-01 gateway routing | pass (unit) | Header stripping, exact-match public paths and 400 on traversal are deliberate behaviour changes |
| M0-02 internal API | pass (unit + in-process HTTP) | `@InternalRoute` is now used by two real routes; HMAC is enforced. Risk: one shared secret, so any service can claim any caller name |
| M0-03 vault | pass | AES-256-GCM envelope, AAD binding, key ring |
| M0-04 credentials | pass (unit) | Spot-checked: secret is write-only, resolved in-process, buffers zeroed |
| M0-05 queue hygiene | pass (unit) | Spot-checked: the Hyper-V job payload is an allow-list with `credentialId` only. Operators must flush old `hyperv-discovery` jobs on upgrade |
| M0-06 audit | pass (unit) | Persisted in migration-center; `HttpAuditSink` is not yet wired elsewhere (M0-11) |
| M0-07 RBAC | pass (metadata tests) | `standalone-inventory DELETE` tightened to admin |
| M0-08 harness | pass | Found F-1: NTLM/MD4 broken on Node 22/24, which makes M1-01 a P0 |
| M0-09 docs | pass | – |
| Not verifiable here | deferred → M0-10 | Postgres migration drill, Redis payload inspection, gateway e2e, viewer→403 e2e |

**Architect decisions taken during M0:**
- ADR-009 §3 / ADR-011: cutover may be confirmed by an engineer, but approval is admin-only.
- ADR-006: pure-JS MD4 for NTLM.
- Manual terminal-state endpoints are tracked as M4-11.
- Frontend discover flow now needs a credential picker (M7-01).
- `PRODUCTION_READINESS.md` row 13 at 🟡 is confirmed.
- Every service gets `PWT_MS_SERVICE_NAME` in both compose files. `migration-center` requires `PWT_MS_CREDENTIAL_MASTER_KEY` in production; the dev key is public and allowlisted in `.gitleaks.toml`.
- `turbo.json` `globalDependencies` includes `test/setup/**`.

**Known environment issue:** `packages/logger/node_modules/uuid` has no `dist/` locally, so specs mock `@pwt-ms/logger`. Needs a clean `npm ci` check in CI.

## 3. Already completed before this plan (this session)
| Commit | Change | Evidence |
|---|---|---|
| `ecd04fd` | V2V/P2V processors fail honestly; validation results `skipped` instead of fake `passed` | 166 unit tests green (hyperv-migration, standalone-migration, validation) |
| `ba90eb3` | Seed users removed from production realm import; `keycloak-prod-users.sh` | Script exercised against fake Keycloak; not yet against real Keycloak 24 |

## 4. Change log
- 2026-11-10 — Plan, backlog, ADRs, agent definitions created (A1).
- 2026-11-12 — M0 implemented by A1, A8, A9 and A10 in two phases; gate conditionally passed. Not committed.
