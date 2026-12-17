# Testing Status

Owner: Agent 10 (QA Engineer). Updated: 2026-11-12.

## 1. Test levels and rules

| Level | Tool | Runs where | Talks to real infrastructure? |
|---|---|---|---|
| Unit | Jest (backend), Vitest (frontend) | CI | **Never.** WinRM and SSH use `FakeHyperVHost` / `FakePhysicalHost` at the transport boundary (M0-08) |
| Adapter fixture tests | Jest | CI | No. They use recorded, sanitised PowerShell/shell JSON output |
| Integration | Jest + Postgres 16 + Redis 7 containers | CI (`test-integration`) | No |
| E2E (API) | Jest through the gateway | CI / staging | No (fake hosts) |
| Frontend E2E | Playwright | CI | No |
| Lab verification | Manual or scripted, results recorded below | Operator lab only | **Yes.** Only test VMs and test servers, never production |

**Rule (ADR-009):** a CI guard fails any automated test that configures a non-fake WinRM or SSH transport. Destructive cmdlets are never executed in automated tests.
This rule is implemented by M0-08 (section 3): `test/setup/no-real-hosts.ts` and the fakes in `packages/discovery-adapters/test/fakes/`.

## 2. Baseline (2026-11-10)
| Area | State |
|---|---|
| Backend unit specs | About 100 files, mocked repositories. hyperv-migration (43 tests), standalone-migration (74) and validation (49) are green after `ecd04fd` |
| `packages/discovery-adapters` | Only `vcenter.adapter.spec.ts`. **No tests** for the WinRM client, NTLM, Hyper-V, SSH or "WMI" adapters |
| Integration | Covers ad-, cloud- and vm-migration, topology, troubleshoot and throttler only. None for migration-center, hyperv-migration or standalone-migration |
| E2E | Health for all services; API e2e needs the local seed users (`npm run keycloak:bootstrap`). Proxied API calls are expected to 404 until M0-01. Since 2026-11-12, `api.e2e-spec.ts` has one real route per in-scope service (ADR-010). **Not executed yet** (no running stack) |
| Frontend | 4 Vitest files (auth/markdown). Not counted in CI coverage (no `test:cov`). Adding `test:cov` needs the `@vitest/coverage-v8` devDependency (not installed), so it stays with M7-07 |
| Lint | ESLint crashes in services (`no-floating-promises` without type info). The crash predates this plan (M8-08) |

## 3. Test harness: fake hosts and real-host guard (M0-08)

### 3.1 Real-host guard (`test/setup/no-real-hosts.ts`)
- **Where it runs:** loaded through Jest `setupFilesAfterEnv` in `packages/discovery-adapters`, `migration-center`, `hyperv-migration`, `standalone-migration` and `validation`. The CI step `node test/setup/check-guard-wiring.js` (job `test-unit`) fails if any of these configs drops it.
- **What it patches:** `net.Socket.prototype.connect`, `http.request/get` and `https.request/get`. This also covers `tls.connect`, undici `fetch`, node-fetch, axios, the WinRM client and ssh2.
- **Error:** any connection to a non-loopback address throws `[no-real-hosts] Blocked outbound connection to <host>:<port> (<via>)`.
- **Allowed:** `127.0.0.0/8`, `::1`, `::ffff:127.x`, `localhost`, `*.localhost`, and IPC/unix sockets. In-process servers (supertest) keep working.
- **Swallowed errors still fail:** every blocked attempt is recorded, and an `afterEach` hook fails the test even when the code under test swallowed the error. For example, `HyperVAdapter.health()` returns `{reachable:false}` instead of throwing.
- **DNS (since M2, 2026-11-30):**
  - **Blocked:** `dns.lookup`, `lookupService`, `reverse` and `resolve*` for non-loopback names. The same functions are blocked on `dns.promises` (also loaded as `dns/promises`) and on both `Resolver` prototypes.
  - **Failure:** the call throws or rejects with `RealDnsQueryBlockedError`, and swallowed queries are still failed by the `afterEach` hook.
  - **Fix:** tests must inject a resolver, for example `fakeTargetResolver`.
  - **Allowed:** loopback names and IP literals.
  - **Spec:** `test/fakes/no-real-hosts.dns.spec.ts`.
- **No opt-out switch.**
- **Not covered:**
  - UDP (`dgram`).
  - Child processes.
  - The root `jest.integration.config.js` and `jest.e2e.config.js`. They are deliberately unguarded because they legitimately call containers or the gateway.

### 3.2 Fakes (`packages/discovery-adapters/test/fakes/`)
| Fake | Boundary | How it is installed (no `src/` change) |
|---|---|---|
| `FakeHyperVHost` / `FakeWinRmHost` + `FakeWinRmClient` | WinRM client | `installFakeWinRmClients([hosts])` spies on `WinRmClient.fromCredentials`, which is the factory `HyperVAdapter.makeClient` uses |
| `FakeHyperVHost` + WS-Man transport | `http.request` / `https.request` | `installFakeWsmanTransport([hosts])` answers Create/Command/Receive/Delete with Basic or NTLM (negotiate, challenge, authenticate), so the **real** `WinRmClient` runs unchanged (for M1-01). It decodes `-EncodedCommand` natively (see below) |
| `FakePhysicalHost` / `FakeSshHost` + `FakeSsh2Client` | `ssh2.Client` | `installFakeSshTransport([hosts])` replaces `require('ssh2').Client`, so `SshAdapter` and `WmiAdapter` run unchanged |

| `fakePhysicalHost({os:'linux'})` → `FakePhysicalHost` (M2) | `ssh2.Client` | `installFakeSshTransport([hosts])`, or `fakeSsh2ClientFactory([hosts]).factory` for the adapter's injectable `clientFactory` |
| `fakePhysicalHost({os:'windows'})` → `FakeWindowsPhysicalHost` (M2) | WinRM client / WS-Man | `fakeWinRmClientFactory([hosts]).factory` (injectable `WinRmClientFactory`), `installFakeWinRmClients` or `installFakeWsmanTransport` |
| `fakeTargetResolver(hosts, overrides?)` (M2) | `resolveAllowedTarget({resolver})` | Answers names from the fake hosts' IP addresses; unknown names reject with ENOTFOUND |

**M2 additions (2026-11-30).**
- **SSH host keys (ADR-013):** every SSH host has a deterministic ssh-ed25519 key blob (`host.hostKey`, `host.hostKeyFingerprint`, `fingerprintOf(blob)` → `SHA256:<base64 without padding>`, `fakeHostKeyBlob(seed)`). `connect()` calls `hostVerifier` (sync or callback form, optional `hostHash`) before authentication, like ssh2 1.17. A rejection emits ssh2's own `Host denied (verification failed)` (`level: 'handshake'`, `fatal: true`), then `close`. Nothing is offered: `authAttempts` and `lastOfferedPassword` stay unchanged. `rotateHostKey()` simulates a rotation or MITM. A loopback ssh2 `Server` test proves the error matches real ssh2. **Semantic change:** for SSH, `authAttempts` now counts only credentials actually offered. Socket and handshake failures count in `transportRequests` only.
- **`sudo` option:** `'nopasswd' | 'password-required' | 'absent'`. `sudo -n X` returns `sudo: a password is required` (exit 1), `bash: line 1: sudo: command not found` (exit 127), or the answer for `X`.
- **Guard:** `sudo -n` is read-only only for the §4b allow-list (`dmidecode` without `--dump-bin`, `lvs`/`vgs`/`pvs`, `mdadm --detail`, `cryptsetup status <name>`). Any other sudo/doas use is a write, including sudo without `-n` or with `-S`, `sudo -n true` and `nohup sudo ...`. `mokutil` other than the list/`--sb-state` forms, `realm join/leave/...` and `cryptsetup` other than `status` are writes. Redirection targets now stop at `;`/`|`/`&` (fixes a false positive on `cmd 2>/dev/null; next`). `2>&1` no longer splits the command.
- **`shell: 'interpret'`:** batched scripts are answered per statement from `on()` rules, `commands` prefix fixtures and a virtual filesystem (`files`/`dirs` for `cat`, `test`/`[`, `ls`). Supported: one-line functions (the adapter's `pb`/`pe` markers), `$1..$9`, `$?`, variables, fd redirections and `exit`. Compound statements (`if`/`for`/`case`, `$(…)`) are answered as a whole, by a rule on their text or by the `unmatched` policy (`error` | `empty-ok` | `not-found` | `fail-test`). `host.statementLog`, `ranStatement()` and `unmatchedStatements` support assertions. `fake-physical.adapter-batch.spec.ts` runs the real `buildLinuxBatch()` output through the fake and `parseLinuxBatchOutput()`.

What every fake host provides:
- **Scripted responses:** `host.on(matcher, {stdout|json, stderr, exitCode})`.
  - A matcher is a RegExp, a script id (`# pwt-script-id: <id>` marker) or a predicate.
  - The latest matching rule wins. `times` limits how often a rule is used.
- **Failures:** set with `failNext(kind, n)`, `failAlways(kind)` or `{fail}` on a single rule.
  - Kinds: `auth`, `timeout`, `connection-refused`, `http-error` (WinRM) and `hang` (SSH, for use with fake timers).
  - Error messages match the real transport, for example `WinRM authentication failed (NTLM)` and `All configured authentication methods failed`.
- **Credential checks:** the `credentials` option, plus `authAttempts` and `transportRequests` counters.
- **Command log:** `commandLog`, `executedCommands()`, `ran()`, `countRuns()`, `unmatchedCommands()`.

**Encoded PowerShell (M1-01, updated 2026-11-18).** Since M1-01 the real `WinRmClient` sends every script as `powershell.exe -NoProfile -NonInteractive -EncodedCommand <base64 UTF-16LE>` and creates the shell with `WINRS_CODEPAGE=65001`.
- **WS-Man fake:** `parseWsmanCommandScript()` reads `<rsp:Arguments>` and decodes `-EncodedCommand`. The legacy `-Command "<xml-escaped script>"` form is still accepted. Decoding happens **before** rule matching, the command log and the read-only guard, so all three see the real script text. Each Command request record has `commandEncoding: 'encoded' | 'command'`, which shows how the script arrived on the wire. A payload that is not canonical base64 of UTF-16LE gets a SOAP fault (HTTP 500).
- **Client-level fake:** `FakeWinRmHost.execute()` also accepts a full command line, either `powershell.exe|pwsh ... -EncodedCommand <b64>` or the bare argument list. It runs the decoded script. This covers `executePowerShell` and `executeCommand`.
- **Accepted parameter spellings:** `-EncodedCommand`, any unambiguous prefix of it (`-enc`, `-encodedc`, ...), `-e`, `-ec`, and `/` instead of `-`.
- **`test/hyperv/helpers/wsman-encoded.ts`** (owned by the Hyper-V engineer, to be deleted) rewrites `-EncodedCommand` into `-Command` before the fake sees it. It still works unchanged. The test "stays backwards compatible with … wsman-encoded.ts" proves this. New tests should call `installFakeWsmanTransport` directly. When the shim is deleted, remove that one test and its import in `fake-winrm.spec.ts`.

**Source-host mode.** `role: 'source'` is the default, and a source host cannot be made writable.
- A command that is not read-only is refused with `ReadOnlyViolationError`. The `afterEach` hook then fails the test, even if the error was swallowed. A test that provokes a violation on purpose calls `host.takeViolations()`.
- **PowerShell allow-list:**
  - Verbs: Get, Compare, Test, ConvertTo, ConvertFrom, Select, Where, ForEach, Measure, Sort, Group.
  - Single cmdlets: Write-Output, Out-String, Join-Path and similar.
  - Everything else is blocked. Remove-, Stop-, Restart-, Set-, New-, Move-, Export-, Import-, Format-, Clear- and Invoke- are reported as destructive.
  - Also blocked: aliases (`rm`, `del`, `kill`, `iex`, ...), native tools (`bcdedit`, `diskpart`, `vssadmin`, ...), .NET write calls and redirection to a file.
  - **Encoded commands are decoded before they are classified.** `classifyPowerShell` finds every `-EncodedCommand` payload: as the whole command line, as a bare argument list, or as a `powershell`/`pwsh` call embedded in a script, single-quoted payloads included. It decodes each payload and classifies the decoded script, recursively up to 4 levels. Violations from inside a payload are prefixed with `in -EncodedCommand:`.
  - A payload that cannot be decoded is itself a violation ("undecodable -EncodedCommand payload (cannot be verified)"). The check fails closed.
  - `classifyShell` applies the same scan, so `powershell -EncodedCommand ...` sent over SSH to a Windows OpenSSH server is checked too.
- **SSH block-list:**
  - Deleting and wiping: `rm`, `dd of=`, `mkfs`.
  - Power and services: `shutdown`, `reboot`, `poweroff`, `halt`, `init 0/6`, `systemctl stop/disable/mask/...`, `kill`.
  - Storage: LVM, mdadm and partition writes, `mount`/`umount`.
  - File writes: `mv`, `cp`, `chmod`, `tee`, `sed -i`, redirection.
  - System changes: packages, firewall, network and hostname.
  - Dynamic code: `eval` and `bash -c`.
  - Before checking, the command is split on `; && || |`, newlines, `$( )` and backticks, and `sudo`/env prefixes are stripped.
- `role: 'target'` and `role: 'staging'` hosts accept writes and log them.

### 3.3 Automated run log (unit tests only, fakes, no real hosts)
| Date | Item | Environment | Command | Result | Evidence |
|---|---|---|---|---|---|
| 2026-11-12 | M0-08 baseline before changes | Local dev workstation, Windows 11, Node v24.19.0, Docker not running | `npx jest` in each package | discovery-adapters 5/5, migration-center 103/103, hyperv-migration 43/43, standalone-migration 74/74, validation 49/49 | Console output in the M0-08 report |
| 2026-11-12 | M0-08 fakes + guard | Same | `npx jest` and `npx jest --coverage` in `packages/discovery-adapters` | 5 suites, 178/178 passed | `command-guard.spec.ts`, `fake-winrm.spec.ts`, `fake-ssh.spec.ts`, `no-real-hosts.guard.spec.ts`, `vcenter.adapter.spec.ts` |
| 2026-11-12 | M0-08 guard active in services | Same | `npx jest` per service | migration-center 11 suites 124/124; hyperv-migration 4 suites 51/51; standalone-migration 6 suites 81/81; validation 7 suites 58/58. No test made a real outbound call | Counts include specs that other agents added in parallel |
| 2026-11-12 | M0-08 guard probe per service | Same | Temporary `test/zz-guard-probe.spec.ts` (deleted after the run) connecting to `10.255.255.1:5985` | Blocked with the guard error in all 4 services | – |
| 2026-11-12 | M0-08 swallowed-error check | Same | Child Jest run of `test/fakes/__fixtures__/swallowed.fixture.ts` | The swallowed real connection test FAILED and the swallowed `Stop-VM` on a source host test FAILED, both as expected. The clean test passed | Asserted by `no-real-hosts.guard.spec.ts` |
| 2026-11-12 | M0-08 wiring check | Same | `node test/setup/check-guard-wiring.js` | 5/5 configs ok | – |
| 2026-11-12 | ADR-010 e2e routes | Same | `tsc --noEmit` over `test/e2e/**` and `test/setup/**` | Compiles. **Not executed** (no running stack) | `test/e2e/helpers/service-routes.ts` |
| 2026-11-18 | M1 phase B: fakes decode `-EncodedCommand` natively (M0-08 follow-up for M1-01) | Local dev workstation, Windows 11, Node v24.19.0, no Docker. Fakes only, no real hosts | `npx jest` in `packages/discovery-adapters`. Baseline before the change: 9 suites, 310/310 | 9 suites, **339/339 passed**, including the Hyper-V engineer's `test/hyperv/*` (md4-ntlm, winrm-client, hyperv-scripts, hyperv-discover). `node test/setup/check-guard-wiring.js`: all configs ok | `fake-winrm.spec.ts` › "blocks an -EncodedCommand Remove-VM from the real client on a source host…" (the real `WinRmClient` sends the script encoded, `commandEncoding: 'encoded'`, the command log has the decoded `Remove-VM` as `blocked`, the violation is acknowledged); "blocks an encoded Remove-VM on a source host (…)" ×4 (client level: full command line, bare arguments, `pwsh -enc`, `executeCommand`); "…nested -EncodedCommand…"; "…undecodable … fail closed"; "still accepts the legacy -Command form"; "stays backwards compatible with … wsman-encoded.ts". `command-guard.spec.ts` › "-EncodedCommand handling" (17 cases, including SSH) |

| 2026-11-30 | M2 phase A: physical fakes (host keys, sudo -n, batch interpreter, Windows physical host), M2 guard rules, DNS guard | Local dev workstation, Windows 11, Node v24.19.0, no Docker. Fakes only, no real hosts or DNS (one in-process ssh2 Server on 127.0.0.1 for the conformance test) | `npx jest` in `packages/discovery-adapters`, `apps/backend/{migration-center,hyperv-migration,standalone-migration,validation}`, `packages/assessment-rules`; `npx tsc --noEmit -p .`; strict `tsc` over `test/fakes/*.ts` + `test/setup/no-real-hosts.ts`; `node test/setup/check-guard-wiring.js` | discovery-adapters 20 suites, **768/768 passed** (including the Linux/Windows adapter specs in `test/physical/**`); migration-center 295/295; hyperv-migration 51/51; standalone-migration 81/81; validation 58/58; assessment-rules 91/91. tsc clean. Wiring ok | `fake-ssh.m2.spec.ts` (host keys, real-ssh2 conformance "sync false / callback false: real and fake emit the same error and never authenticate", sudo modes), `fake-physical.spec.ts` (interpreter, `fakePhysicalHost`, `fakeWinRmClientFactory`, `fakeTargetResolver`), `fake-physical.adapter-batch.spec.ts`, `command-guard.m2.spec.ts`, `no-real-hosts.dns.spec.ts` |

### 3.4 Findings from the harness (for owners)
- **F-1 (A2, M1-01): NTLM cannot work on the shipped runtime.** *Closed 2026-11-18 (fake-verified):* the pure-TS MD4 landed with M1-01. `fake-winrm.spec.ts` › "NTLM: Type 1 negotiate → Type 2 challenge → Type 3 authenticate completes…" now passes on Node 24. A lab run is still open (M1-08).
  - `ntlm.ts` `buildType3Message` uses `createHash('md4')`. On Node 24 / OpenSSL 3.5 this throws `error:0308010C:digital envelope routines::unsupported`.
  - The production images are `node:22-alpine` (OpenSSL 3), which also lacks MD4 unless the legacy provider is enabled.
  - Result: every NTLM WinRM connection fails after the Type 1/Type 2 exchange, and the adapter reports it as a connection error.
  - Evidence: `fake-winrm.spec.ts` › "NTLM: answers the Type 1 negotiate…" (the MD4-less branch).
  - Fix options: a pure-JS MD4, or an HTTPS path with Basic or Kerberos.
- **F-2 (A2, M1-01): a bad password is retried.** *Closed 2026-11-18 (fake-verified):* the tripwire is now a normal `it` and passes, with exactly one auth attempt. With the default `retries: 2`, `WinRmClient` makes 3 authentication attempts after a 401.
  - The `it.failing` tripwire "M1-01: … exactly one auth attempt" tracks this. It starts reporting as broken once M1-01 is fixed; then convert it to a normal `it`.
- **F-3 (A2): a non-zero PowerShell exit is typed as a connection error.** `HyperVAdapter.execPowerShell` wraps `PowerShell exited N: …` as `DiscoveryConnectionError`. ADR-006 wants `remote-script`.
- **F-4 (A3): `SshAdapter` mistypes auth failures and ignores exit codes.** It maps ssh2's `client-authentication` error to `DiscoveryConnectionError` instead of `DiscoveryAuthError`.

### 3.5 Integration runs (real Postgres + Redis containers, fake discovery transport, loopback only)
| Date | Item | Environment | Command | Result | Evidence |
|---|---|---|---|---|---|
| 2026-12-17 | M3-03 + M0-10 (partial): inventory → assessment round trip | Local dev workstation, Windows 11, Node v24.19.0. Compose project `pwt-it` (`docker-compose.services.yml`): Postgres 16 + Redis 7 on localhost, all 19 migration sets applied. migration-center and risk-analysis AppModules booted in-process on 127.0.0.1 with real TypeORM, Bull worker, Redis throttler/nonce store, the unchanged JWT guard against a local JWKS (RSA key generated per run; Keycloak not contacted), the real HMAC client/guard (dev secret from `docker-compose.yml`), and the vault with the public dev master key. Only `HYPERV_ADAPTER` / `PHYSICAL_ADAPTER_FACTORY` are overridden; they return the anonymised lab fixture `test/integration/fixtures/lab-2026-12-14-workstation.json`. The no-real-hosts guard is loaded in the spec | `npx jest -c jest.integration.config.js test/integration/m3-inventory-assessment.integration.spec.ts` with `PWT_MS_DB_*` for the compose DB | **15/15 passed.** Discover → 202 `{runId}` → Bull worker → both runs `succeeded`. Host: `freeRamGb` 38.2, 14 config versions, 2 storage locations, 2 switches, 0 VMs. Server: inventory with 325 services, 1 disk, 6 volumes, 7 NICs, UEFI/Secure Boot/TPM 2.0, 0 findings, `blockerCount` 0. Secret: no match in any of the 70 public tables or any of the 27 Redis keys. Two `credential.resolve` audit rows (one per run, actor `system:migration-center`, no secret). Assessment over HMAC (both internal routes 200, signed by `risk-analysis`): #1 `target.memory.capacity` fail/blocker (63.43 > 38.2 GiB), network and storage `unknown`. #2 (`D:\`, full NIC mapping, 32 GiB) storage fail/blocker (1144.6 > 378.24 GiB), network and memory pass. #3 (bad mapping, `C:\`) network fail/blocker (1 missing, 1 invalid), storage fail (21.09 GiB free). Negative checks: no HMAC, JWT only, forged, gateway-signed and replayed nonce all return 401; viewer gets 403 on discover and on assess. Cleanup: every created row and Bull job is removed (`audit_events` 0 before, 0 after). Defects D1–D4 are listed below | Spec log `[evidence]` lines. 5 other `test/integration` specs fail before and after this change because the database `pwt-migration_test` does not exist |

**Findings from this run.** D1–D3 were fixed on 2026-12-17 and the spec now checks them as regressions: the 5a probe uses the compose-style base URL, D3 expects 201, and D2 fails fast. Re-run: **15/15 passed with no workarounds.** D4 is resolved in the plan.
- **D1 (A8 risk-analysis, blocker for M3-03 in compose):** `RiskAnalysisService.assessFromInventory` calls `/internal/inventory/...` without the `/migration-center` global prefix. With the default base URL (`http://migration-center:3119`), migration-center answers 404 to both signed calls and the assessment returns 500. The spec observed this in test 5a. hyperv-migration already uses `/migration-center/internal/...`. Minimal fix: prefix both paths with `/migration-center`. **Fixed:** both paths are prefixed.
- **D2 (entity owners / Database Engineer):** `tenantId` is declared as `@Column({ nullable: true }) tenantId?: string | null` without a type. With the services' strict tsconfig, `design:type` is `Object` and TypeORM fails at boot with `DataTypeNotSupportedError`. This affects migration-center (ActivityLog, MigrationCheckpoint, MigrationPhase, MigrationRollback, MigrationTask) and risk-analysis (RiskAssessment). The same pattern exists in hyperv-migration, standalone-migration and validation. Minimal fix: `{ type: 'varchar', nullable: true }`. **Fixed:** `type: 'varchar'` on all 12 entities (matching the `character varying` migrations). Without this fix, `npm run migrate:all` failed for migration-center and validation.
- **D3 (A1 migration-center):** `CreateMigrationProjectDto.sourceEnvironment/targetEnvironment` have no class-validator decorators. With `forbidNonWhitelisted`, `POST /migration-center/migration-projects` returns 400 for any body that contains them. Minimal fix: `@IsObject()` (or `@ValidateNested`). **Fixed:** `@IsObject()` on both fields.
- **D4 (contract drift, Lead Architect):** Bull job data is now `{runId, hostId|serverId, tenantId}`. §4a/§4b still say `{runId, hostId}` / `{runId, serverId}` only. `tenantId` is not secret. **Resolved:** the plan (§4a/§4b) now allows `tenantId` in job data. It is non-secret routing data, and the worker still reads every setting and the credential reference from the DB.

## 4. Lab verification log
| Date | Milestone | Environment | Scenario | Result | Evidence |
|---|---|---|---|---|---|
| 2026-12-14 | M1-08 (partial), M2-07 (Windows, partial), M3-02 (partial) | Developer workstation: Windows 11 Pro 10.0.26300, client Hyper-V 10.0.26100, Intel Core Ultra 7, 64 GB, NVMe GPT/UEFI, Secure Boot, TPM 2.0, BitLocker on C:/D:. WinRM HTTPS on 127.0.0.1:5986 (self-signed cert, `--insecure`), NTLM, local account `pwt-lab`. 0 VMs on the host | `scripts/lab/local-hyperv-lab.cjs` (read-only): Hyper-V test-connection, discover ×2, VM ids stable, wrong password, physical (Windows) test-connection + discover, physical rules, V2V disk rules, P2V source→target rules | **Pass with an admin token:** all 10 steps OK. Hyper-V host, capabilities (config versions 8.0–12.0, default 12.0), 2 storage locations and 2 switches. Wrong password → `auth` after one attempt (8 ms). Physical: 1 NVMe GPT disk with stable `eui.` key, 7 partitions with ESP, 6 volumes (BitLocker C:/D: reported as protection `suspended`), 7 NICs, 325 services, 3 controllers. Client SKU → features `not-applicable`. P2V rules: memory blocker (source 63.4 GB > host free 38.2 GB, correct), network and storage `unknown` because no mapping or path was given. **Non-admin token (Hyper-V Administrators + Remote Management Users):** physical discovery degraded honestly (21 `insufficient-privileges` warnings, nulls, 5 `unknown` findings, no failure); Hyper-V denied (see findings L-4/L-5). **Not covered:** VMs (none on host), Server SKU, cluster, Linux, Kerberos | `.lab-evidence/local-hyperv-2026-12-14T20-39-50-147Z.json` SHA-256 `5fe7a602491b54951f8c8e03ba57a445c09e51a76c9c28c2bfa63875aefa090f` (admin run); `…20-31-11-588Z.json` SHA-256 `cd769c907b68a694e8c339b0b7403814e0bd2470d4aa821ca2781255fbc7112e` (non-admin run). Git-ignored; machine details |

### 4.1 Real-host findings from the first lab run (2026-12-14)
These are the first real-host defects. **The fakes had hidden all of them.**

- **L-1 (fixed): the WinRM client sent NTLM in the wrong scheme.** It sent `Authorization: NTLM …`.
  - A default Windows WinRM service (`Negotiate=true`) offers only `Negotiate`, and answers the `NTLM` scheme with no challenge. NTLM logon therefore failed on every default host, for both M1 Hyper-V and M2 Windows discovery.
  - Fix: NTLMSSP tokens are now sent inside `Negotiate`, and challenges are accepted in both schemes.
  - The fake now behaves like Windows: it rejects the `NTLM` scheme without a challenge.
- **L-2 (fixed): the WinRM client used the wrong namespace for `Action`.** It sent `<w:Action>` (WS-Management namespace) with `mustUnderstand="true"`. Windows rejects that with HTTP 500.
  - Fix: `<a:Action>` (WS-Addressing), as the WS-Management spec requires.
  - The fake now rejects the old form with the same 500.
- **L-3 (fixed): shell access denied was typed as a connection error.** When the logon works but the account may not open a remote shell, Windows answers with HTTP 500 and WSManFault Code 5. This was typed `connection`.
  - Fix: it is now `auth`, with an actionable message, and it is never retried.
  - A new fake mode, `shellAccessDenied`, covers it with a regression spec.
- **L-4 (documentation, ADR-006 corrected): "Hyper-V Administrators" alone is not enough remotely.** On this host a non-admin local account with Hyper-V Administrators and Remote Management Users still failed:
  - The WinRM shell is granted only to Administrators by the default RootSDDL.
  - With a network logon token, Hyper-V answered "authorization policy" denied, and WMI/CIM in `root\cimv2` was denied too.
  - The same account works locally (`runas`: `Get-VM` and CIM OK).
- **L-5 (documentation): local administrator accounts are filtered by remote UAC.** A local, non-built-in administrator account gets a filtered token over WinRM, unless `LocalAccountTokenFilterPolicy=1`.
  - Domain accounts in the local Administrators group are not filtered. That is the expected production setup.
  - The lab used `LocalAccountTokenFilterPolicy=1` temporarily and reverted it.
- **L-6 (fixed): keep-alive socket listeners leaked.** Reused keep-alive sockets got one more `connect` listener per request (`MaxListenersExceededWarning`). Fixed.
- **L-7 (lab setup): IPv6 `::1` was reset.** `localhost` resolves to `::1` first, and an HTTPS listener bound to `IP:127.0.0.1` resets IPv6 connections. The lab script uses `127.0.0.1`.
- **Open (verify): BitLocker protection status.** Both encrypted volumes came back as protection `suspended` (`ProtectionStatus Off`). This still has to be cross-checked against `Get-BitLockerVolume` / `manage-bde -status` on the host. `Off` while encryption is still in progress, or on Windows 11 device encryption before activation, also maps to `suspended`.

## 5. Required scenario coverage (filled in per milestone)
- **M1:** valid credentials; wrong password (exactly one attempt, `auth` error shown); host unreachable; Hyper-V role missing; Gen1 VM; Gen2 VM with Secure Boot; VM with differencing disk; clustered host; re-sync keeps VM ids.
- **M2:** Windows UEFI and BIOS; Linux with and without LVM; no-sudo partial inventory; unsupported config flagged.
- **M4:** each strategy; preflight rejection per prerequisite; approval invalidated by a plan change; resume after a failure at each step; cutover confirmation mismatch rejected; recovery verified.
- **M5:** Windows and Linux capture with consistency label; conversion hash check; Gen1/Gen2 first boot; source asserted untouched (fake transport records no write commands).
- **M6:** each probe pass, fail and unknown; acceptance blocked without evidence.
