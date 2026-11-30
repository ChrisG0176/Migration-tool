/**
 * Physical-server fakes for M2 discovery tests (ADR-009 §5, IMPLEMENTATION_PLAN.md §4b).
 *
 *   const lnx = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx01', addresses: ['10.0.1.21'],
 *     sudo: 'nopasswd', ...linuxBaselineFixtures(), commands: { 'sudo -n dmidecode': '...' } });
 *   const win = fakePhysicalHost({ os: 'windows', hostname: 'srv-win01', addresses: ['10.0.1.31'],
 *     scripts: { 'Get-CimInstance': { json: {...} } } });
 *
 * Linux hosts are FakePhysicalHost (ssh2 fake) in `shell: 'interpret'` mode, so a batched
 * inventory script is answered statement by statement. Windows hosts are FakeWindowsPhysicalHost
 * (WinRM fake); `-EncodedCommand` scripts are decoded before matching. Both default to
 * `unmatched: 'empty-ok'`: any read-only command nobody scripted succeeds with empty output, so
 * tests do not depend on the adapters' exact command strings. The read-only guard still runs on
 * every command first.
 *
 * All fixture values here are SYNTHETIC.
 */
import type { TargetResolver } from '../../src/target-policy';
import { CommandMatcher, FakeHostBase, FakeHostOptions, FakeResponse, ResolvedCommand } from './fake-host-base';
import { FakeCommandFixtures, FakePhysicalHost, FakeSudoMode, FakeUnmatchedPolicy } from './fake-ssh';
import { FakeWinRmHost } from './fake-winrm';

// =============================================================================================
// Windows
// =============================================================================================

/**
 * Script fixtures for a Windows host. Record keys are SUBSTRINGS of the decoded script (a whole
 * inventory script is one exec, so a cmdlet name is a natural key); the array form also takes
 * RegExp / predicate matchers. Later entries win, like `host.on()`.
 */
export type FakeScriptFixtures = Record<string, string | FakeResponse> | Array<[CommandMatcher, string | FakeResponse]>;

export interface FakeWindowsPhysicalHostOptions extends FakeHostOptions {
  scripts?: FakeScriptFixtures;
  /** 'error' (default for the class), 'empty-ok', 'fail-test'. 'not-found' behaves like 'error'. */
  unmatched?: FakeUnmatchedPolicy;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A physical Windows server reached over WinRM. */
export class FakeWindowsPhysicalHost extends FakeWinRmHost {
  declare protected readonly options: FakeWindowsPhysicalHostOptions;

  constructor(options: FakeWindowsPhysicalHostOptions) {
    super(options);
    const s = options.scripts ?? [];
    for (const [m, v] of Array.isArray(s) ? s : Object.entries(s)) {
      const matcher = typeof m === 'string' ? new RegExp(escapeRe(m)) : m;
      this.on(matcher, typeof v === 'string' ? { stdout: v } : v);
    }
  }

  protected resolve(command: string): ResolvedCommand | undefined {
    const r = super.resolve(command);
    if (r) return r;
    const policy = this.options.unmatched ?? (this.options.failOnUnmatched ? 'fail-test' : 'error');
    if (policy === 'empty-ok') return { result: { stdout: '', stderr: '', exitCode: 0 }, label: 'unmatched-policy' };
    if (policy === 'fail-test') throw new Error(`[fake-host] No scripted response on '${this.hostname}' for: ${command.trim().split('\n')[0]}`);
    return undefined;
  }
}

// =============================================================================================
// Factory
// =============================================================================================

interface PhysicalCommon {
  hostname: string;
  addresses?: string[];
  credentials?: FakeHostOptions['credentials'];
  /** Default 'empty-ok'. */
  unmatched?: FakeUnmatchedPolicy;
  extraReadOnly?: string[];
}

export interface FakeLinuxPhysicalSpec extends PhysicalCommon {
  os: 'linux';
  /** Raw blob or seed (see fakeHostKeyBlob). */
  hostKey?: Buffer | string;
  /** Default 'password-required' (a typical non-root service account). */
  sudo?: FakeSudoMode;
  commands?: FakeCommandFixtures;
  files?: Record<string, string>;
  dirs?: string[];
}

export interface FakeWindowsPhysicalSpec extends PhysicalCommon {
  os: 'windows';
  scripts?: FakeScriptFixtures;
}

export function fakePhysicalHost(spec: FakeLinuxPhysicalSpec): FakePhysicalHost;
export function fakePhysicalHost(spec: FakeWindowsPhysicalSpec): FakeWindowsPhysicalHost;
export function fakePhysicalHost(spec: FakeLinuxPhysicalSpec | FakeWindowsPhysicalSpec): FakePhysicalHost | FakeWindowsPhysicalHost {
  const common: FakeHostOptions = {
    hostname: spec.hostname,
    addresses: spec.addresses,
    credentials: spec.credentials,
    extraReadOnly: spec.extraReadOnly,
    role: 'source', // physical sources are always read-only (ADR-009)
  };
  if (spec.os === 'windows') {
    return new FakeWindowsPhysicalHost({ ...common, scripts: spec.scripts, unmatched: spec.unmatched ?? 'empty-ok' });
  }
  return new FakePhysicalHost({
    ...common,
    shell: 'interpret',
    hostKey: spec.hostKey,
    sudo: spec.sudo ?? 'password-required',
    commands: spec.commands,
    files: spec.files,
    dirs: spec.dirs,
    unmatched: spec.unmatched ?? 'empty-ok',
  });
}

/**
 * A SYNTHETIC bare-metal RHEL-like baseline (UEFI, Secure Boot on, no Hyper-V modules loaded) that
 * tests spread into a linux spec and override: `{ ...linuxBaselineFixtures(), commands: {...} }`.
 * Override `commands` by spreading too: `commands: { ...base.commands, 'uname -s': 'FreeBSD\n' }`.
 */
export function linuxBaselineFixtures(): { files: Record<string, string>; dirs: string[]; commands: Record<string, string | FakeResponse> } {
  return {
    files: {
      '/etc/os-release':
        'NAME="Red Hat Enterprise Linux"\nVERSION="9.4 (Plow)"\nID="rhel"\nID_LIKE="fedora"\nVERSION_ID="9.4"\nPRETTY_NAME="Red Hat Enterprise Linux 9.4 (Plow)"\n',
      '/etc/hostname': 'srv-lnx01.lab.test\n',
      '/proc/meminfo': 'MemTotal:       16303412 kB\nMemFree:         9123456 kB\nMemAvailable:   12345678 kB\n',
      '/proc/uptime': '86400.00 172800.00\n',
      '/proc/loadavg': '0.12 0.10 0.05 1/321 4242\n',
      '/sys/class/dmi/id/sys_vendor': 'Fabrikam Servers Inc.\n',
      '/sys/class/dmi/id/product_name': 'FS-1100 Gen10\n',
      '/sys/class/dmi/id/product_serial': 'SYNTH-0001\n',
      '/sys/class/dmi/id/bios_version': '2.14.1\n',
      '/sys/firmware/efi/fw_platform_size': '64\n',
      '/sys/class/tpm/tpm0/tpm_version_major': '2\n',
    },
    dirs: ['/sys/firmware/efi', '/sys/class/tpm/tpm0', '/sys/block/sda'],
    commands: {
      'uname -s': 'Linux\n',
      'uname -r': '5.14.0-427.13.1.el9_4.x86_64\n',
      'uname -m': 'x86_64\n',
      'uname -n': 'srv-lnx01\n',
      'uname -a': 'Linux srv-lnx01 5.14.0-427.13.1.el9_4.x86_64 #1 SMP PREEMPT_DYNAMIC x86_64 x86_64 x86_64 GNU/Linux\n',
      hostname: 'srv-lnx01.lab.test\n',
      'id -u': '1001\n',
      'id -un': 'svc-inventory\n',
      'systemd-detect-virt': { stdout: 'none\n', exitCode: 1 },
      'mokutil --sb-state': 'SecureBoot enabled\n',
    },
  };
}

// =============================================================================================
// Target policy resolver
// =============================================================================================

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * A `TargetResolver` for `resolveAllowedTarget()` that answers from the fake hosts' addresses,
 * so tests never touch real DNS. A name resolves to the IP literals among the matching host's
 * addresses; `overrides` force an answer (e.g. `{ 'evil.lab.test': ['127.0.0.1'] }` to test the
 * policy). Unknown names reject like getaddrinfo (ENOTFOUND).
 */
export function fakeTargetResolver(hosts: FakeHostBase[], overrides: Record<string, string[]> = {}): TargetResolver {
  return async (name: string) => {
    const key = name.toLowerCase();
    if (overrides[key] ?? overrides[name]) return [...(overrides[key] ?? overrides[name])];
    const host = hosts.find((h) => h.answersOn(name));
    const ips = host ? host.addresses.filter((a) => IPV4.test(a) || a.includes(':')) : [];
    if (ips.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: 'ENOTFOUND', hostname: name });
    return ips;
  };
}

