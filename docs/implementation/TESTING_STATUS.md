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
- **No opt-out switch.**
- **Not covered:**
  - DNS lookups (`dns.lookup` runs in the libuv thread pool).
  - UDP (`dgram`).
  - Child processes.
  - The root `jest.integration.config.js` and `jest.e2e.config.js`. They are deliberately unguarded because they legitimately call containers or the gateway.

### 3.2 Fakes (`packages/discovery-adapters/test/fakes/`)
| Fake | Boundary | How it is installed (no `src/` change) |
|---|---|---|
| `FakeHyperVHost` / `FakeWinRmHost` + `FakeWinRmClient` | WinRM client | `installFakeWinRmClients([hosts])` spies on `WinRmClient.fromCredentials`, which is the factory `HyperVAdapter.makeClient` uses |
| `FakeHyperVHost` + WS-Man transport | `http.request` / `https.request` | `installFakeWsmanTransport([hosts])` answers Create/Command/Receive/Delete with Basic or NTLM negotiate, so the **real** `WinRmClient` runs unchanged (for M1-01) |
| `FakePhysicalHost` / `FakeSshHost` + `FakeSsh2Client` | `ssh2.Client` | `installFakeSshTransport([hosts])` replaces `require('ssh2').Client`, so `SshAdapter` and `WmiAdapter` run unchanged |

What every fake host provides:
- **Scripted responses:** `host.on(matcher, {stdout|json, stderr, exitCode})`.
  - A matcher is a RegExp, a script id (`# pwt-script-id: <id>` marker) or a predicate.
  - The latest matching rule wins. `times` limits how often a rule is used.
- **Failures:** set with `failNext(kind, n)`, `failAlways(kind)` or `{fail}` on a single rule.
  - Kinds: `auth`, `timeout`, `connection-refused`, `http-error` (WinRM) and `hang` (SSH, for use with fake timers).
  - Error messages match the real transport, for example `WinRM authentication failed (NTLM)` and `All configured authentication methods failed`.
- **Credential checks:** the `credentials` option, plus `authAttempts` and `transportRequests` counters.
- **Command log:** `commandLog`, `executedCommands()`, `ran()`, `countRuns()`, `unmatchedCommands()`.

**Source-host mode.** `role: 'source'` is the default, and a source host cannot be made writable.
- A command that is not read-only is refused with `ReadOnlyViolationError`. The `afterEach` hook then fails the test, even if the error was swallowed. A test that provokes a violation on purpose calls `host.takeViolations()`.
- **PowerShell allow-list:**
  - Verbs: Get, Compare, Test, ConvertTo, ConvertFrom, Select, Where, ForEach, Measure, Sort, Group.
  - Single cmdlets: Write-Output, Out-String, Join-Path and similar.
  - Everything else is blocked. Remove-, Stop-, Restart-, Set-, New-, Move-, Export-, Import-, Format-, Clear- and Invoke- are reported as destructive.
  - Also blocked: aliases (`rm`, `del`, `kill`, `iex`, ...), native tools (`bcdedit`, `diskpart`, `vssadmin`, ...), .NET write calls and redirection to a file.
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

### 3.4 Findings from the harness (for owners)
- **F-1 (A2, M1-01): NTLM cannot work on the shipped runtime.**
  - `ntlm.ts` `buildType3Message` uses `createHash('md4')`. On Node 24 / OpenSSL 3.5 this throws `error:0308010C:digital envelope routines::unsupported`.
  - The production images are `node:22-alpine` (OpenSSL 3), which also lacks MD4 unless the legacy provider is enabled.
  - Result: every NTLM WinRM connection fails after the Type 1/Type 2 exchange, and the adapter reports it as a connection error.
  - Evidence: `fake-winrm.spec.ts` › "NTLM: answers the Type 1 negotiate…" (the MD4-less branch).
  - Fix options: a pure-JS MD4, or an HTTPS path with Basic or Kerberos.
- **F-2 (A2, M1-01): a bad password is retried.** With the default `retries: 2`, `WinRmClient` makes 3 authentication attempts after a 401.
  - The `it.failing` tripwire "M1-01: … exactly one auth attempt" tracks this. It starts reporting as broken once M1-01 is fixed; then convert it to a normal `it`.
- **F-3 (A2): a non-zero PowerShell exit is typed as a connection error.** `HyperVAdapter.execPowerShell` wraps `PowerShell exited N: …` as `DiscoveryConnectionError`. ADR-006 wants `remote-script`.
- **F-4 (A3): `SshAdapter` mistypes auth failures and ignores exit codes.** It maps ssh2's `client-authentication` error to `DiscoveryConnectionError` instead of `DiscoveryAuthError`.

## 4. Lab verification log
| Date | Milestone | Environment | Scenario | Result | Evidence |
|---|---|---|---|---|---|
| – | – | – | – | – | – |

## 5. Required scenario coverage (filled in per milestone)
- **M1:** valid credentials; wrong password (exactly one attempt, `auth` error shown); host unreachable; Hyper-V role missing; Gen1 VM; Gen2 VM with Secure Boot; VM with differencing disk; clustered host; re-sync keeps VM ids.
- **M2:** Windows UEFI and BIOS; Linux with and without LVM; no-sudo partial inventory; unsupported config flagged.
- **M4:** each strategy; preflight rejection per prerequisite; approval invalidated by a plan change; resume after a failure at each step; cutover confirmation mismatch rejected; recovery verified.
- **M5:** Windows and Linux capture with consistency label; conversion hash check; Gen1/Gen2 first boot; source asserted untouched (fake transport records no write commands).
- **M6:** each probe pass, fail and unknown; acceptance blocked without evidence.
