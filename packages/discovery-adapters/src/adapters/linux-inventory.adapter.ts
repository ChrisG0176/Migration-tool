// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — Linux physical server inventory (SSH)
//
// Read-only discovery of a Linux server (backlog M2-02, contract PhysicalDiscoveryResultV1,
// IMPLEMENTATION_PLAN.md §4b, host key pinning ADR-013). Rules:
// - Every command is read-only. `assertReadOnlyShellCommand` checks each section against a positive
//   allow-list before anything is sent (ADR-009: discovery never changes a source).
// - Commands run with LC_ALL=C, stdin closed and no pty, so nothing can prompt. `sudo -n` is used only
//   for the allow-listed privileged commands (dmidecode, lvs/vgs/pvs, mdadm --detail, cryptsetup status)
//   and only when `useSudo` is set and the account is not root. A refused sudo is a warning
//   ('insufficient-privileges'), never a failure, and no password is ever sent to sudo.
// - The SSH host key is verified in ssh2's `hostVerifier`, i.e. before authentication: a mismatch with
//   the pinned fingerprint aborts the handshake before any credential is offered.
// - Values that cannot be read are `null`, never defaults. Gaps become `warnings` (run 'partial').
// - Commands are batched into a few exec calls (probe, system, privileged). Each command is one
//   "section" framed by marker lines on stdout and stderr, so output, errors and exit code are known
//   per command.
import { createHash } from 'crypto';
import { Client } from 'ssh2';
import type { ConnectConfig } from 'ssh2';
import type {
  PhysicalDiscoveryResultV1,
  PhysicalDiscoveryWarning,
  PhysicalCollectionGapReason,
  PhysicalDiskV1,
  PhysicalPartitionV1,
  PhysicalVolumeV1,
  PhysicalLvmV1,
  PhysicalSoftwareRaidV1,
  PhysicalStorageControllerV1,
  PhysicalNicV1,
  PhysicalServiceV1,
  PhysicalHyperVGuestSupportV1,
  PhysicalUtilisationV1,
  PhysicalOsV1,
  PhysicalHardwareV1,
  PhysicalFirmwareV1,
  PhysicalBootMode,
  PhysicalPartitionStyle,
  PhysicalVolumeEncryption,
} from '@pwt-ms/types';
import { SshCredentials } from '../credentials';
import {
  DiscoveryAuthError,
  DiscoveryConnectionError,
  DiscoveryHostKeyMismatchError,
  DiscoveryParseError,
  DiscoveryTimeoutError,
  DiscoveryUnsupportedOsError,
  discoveryErrorTypeOf,
} from '../errors';
import { resolveAllowedTarget, TargetResolver } from '../target-policy';

// ─── Public types ─────────────────────────────────────────────────────────────

/** Version of the command set below. Bump on every command change (recorded on the run). */
export const LINUX_INVENTORY_SCRIPT_VERSION = 'linux-inventory/2026-11-19.1';

/** Commands that may be run through `sudo -n` (IMPLEMENTATION_PLAN.md §4b). Nothing else is ever elevated. */
export const LINUX_SUDO_ALLOWED_COMMANDS = ['dmidecode', 'lvs', 'vgs', 'pvs', 'mdadm', 'cryptsetup'] as const;

/** Hyper-V guest kernel modules looked for on the source (P2V boot readiness). */
export const HYPERV_GUEST_MODULES = ['hv_vmbus', 'hv_storvsc', 'hv_netvsc', 'hv_utils', 'hyperv_keyboard', 'hid_hyperv'] as const;

/** Minimal exec channel surface of ssh2's ClientChannel used by the adapter. */
export interface SshExecChannelLike {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  on(event: 'exit', listener: (code: number | null, signal?: string) => void): unknown;
  on(event: 'close', listener: (code?: number | null, signal?: string) => void): unknown;
  on(event: string, listener: (...args: any[]) => void): unknown;
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown };
  end(): unknown;
  close?(): unknown;
}

/** Minimal surface of an ssh2 `Client` used by the adapter (the real Client satisfies it). */
export interface SshClientLike {
  connect(config: ConnectConfig): unknown;
  on(event: 'ready', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error & { level?: string; code?: string }) => void): unknown;
  on(event: 'close' | 'end', listener: () => void): unknown;
  on(event: string, listener: (...args: any[]) => void): unknown;
  exec(command: string, options: { pty?: boolean }, callback: (err: Error | undefined, channel: SshExecChannelLike) => void): unknown;
  end(): unknown;
  destroy?(): unknown;
}

/** Creates one SSH client per connection. Injectable for tests (default: `new ssh2.Client()`). */
export type SshClientFactory = () => SshClientLike;

export interface LinuxInventoryAdapterOptions {
  /** Registered address (hostname, FQDN or IP). Checked with `resolveAllowedTarget()` before connecting. */
  host: string;
  /** Default 22. */
  port?: number;
  /** Password, or private key (+ passphrase). When both are set only the key is used (one auth attempt). */
  credentials: SshCredentials;
  /** Pinned 'SHA256:<base64>' host key fingerprint, or null for trust on first use (ADR-013). */
  expectedHostKeyFingerprint: string | null;
  /** Run the allow-listed privileged commands through `sudo -n` (never prompts, never sends a password). */
  useSudo: boolean;
  /** SSH handshake + auth timeout. Default: credentials.timeout, else 30 s. */
  connectTimeoutMs?: number;
  /** Limit for one exec batch. Default 120 s. */
  commandTimeoutMs?: number;
  clientFactory?: SshClientFactory;
  resolver?: TargetResolver;
  /** Development only (PWT_MS_INVENTORY_ALLOW_LOOPBACK=true). */
  allowLoopback?: boolean;
}

export interface LinuxTestConnectionResult {
  hostname: string | null;
  osName: string | null;
  /** root, or a working `sudo -n` when useSudo is set; null when it could not be determined. */
  elevated: boolean | null;
  /** Observed 'SHA256:<base64>' host key fingerprint (pin it on first success, ADR-013). */
  hostKeyFingerprint: string;
}

// ─── Host key fingerprint (OpenSSH format) ────────────────────────────────────

/** 'SHA256:' + unpadded base64 of SHA-256 over the raw host key blob, exactly as `ssh-keygen -lf` prints it. */
export function sshHostKeyFingerprint(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

function normaliseFingerprint(fp: string): string {
  const s = fp.trim().replace(/^SHA256:/i, '').replace(/=+$/, '');
  return `SHA256:${s}`;
}

// ─── Read-only enforcement ────────────────────────────────────────────────────

/** Executables a section may start with. Everything else is refused before it is sent. */
const ALLOWED_EXECUTABLES = new Set([
  'uname', 'id', 'hostname', 'cat', 'printf', 'echo', 'systemd-detect-virt', 'lscpu', 'grep', 'cut', 'date',
  'sleep', '[', 'test', 'readlink', 'mokutil', 'od', 'lsblk', 'findmnt', 'df', 'lspci', 'ip', 'resolvectl',
  'realm', 'command', 'systemctl', 'dmidecode', 'lvs', 'vgs', 'pvs', 'mdadm', 'cryptsetup', 'sudo', 'export',
  'true', 'pb', 'pe',
]);
const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', '{', '}', '!']);

function checkSimpleCommand(words: string[], violations: string[], viaSudo = false): void {
  const [exe, ...args] = words;
  if (!ALLOWED_EXECUTABLES.has(exe)) {
    violations.push(`'${exe}' is not on the read-only allow-list`);
    return;
  }
  const bad = (why: string): void => {
    violations.push(`'${words.slice(0, 4).join(' ')}': ${why}`);
  };
  switch (exe) {
    case 'sudo': {
      if (viaSudo) return bad('nested sudo');
      if (args[0] !== '-n') return bad('sudo must be non-interactive (sudo -n)');
      const inner = args.slice(1);
      if (!(LINUX_SUDO_ALLOWED_COMMANDS as readonly string[]).includes(inner[0])) return bad('command is not on the sudo allow-list');
      checkSimpleCommand(inner, violations, true);
      return;
    }
    case 'systemctl':
      if (!['list-units', 'list-unit-files'].includes(args[0])) bad('only list-units / list-unit-files are allowed');
      return;
    case 'ip': {
      const rest = args.filter((a) => !/^-(j|d|4|6|o|json|details)$/.test(a));
      if (!['addr', 'address', 'route', 'link'].includes(rest[0]) || (rest[1] !== undefined && rest[1] !== 'show')) bad('only "ip ... show" is allowed');
      return;
    }
    case 'hostname':
      if (args.some((a) => !['-f', '-s', '-d'].includes(a))) bad('hostname may only be read');
      return;
    case 'date':
      if (args.some((a) => !(a === '-u' || a.startsWith('+')))) bad('date may only be read');
      return;
    case 'mdadm':
      if (!(args.length === 2 && args[0] === '--detail' && /^\/dev\/md[\w/.-]*$/.test(args[1]))) bad('only mdadm --detail /dev/mdX is allowed');
      return;
    case 'cryptsetup':
      if (!(args.length === 2 && args[0] === 'status')) bad('only cryptsetup status is allowed');
      return;
    case 'dmidecode':
      if (!((args.length === 2 && args[0] === '-s') || (args.length === 1 && args[0] === '--version'))) bad('only dmidecode -s <keyword> / --version is allowed');
      return;
    case 'mokutil':
      if (!(args.length === 1 && args[0] === '--sb-state')) bad('only mokutil --sb-state is allowed');
      return;
    case 'realm':
      if (args[0] !== 'list') bad('only realm list is allowed');
      return;
    case 'resolvectl':
      if (!['dns', 'status'].includes(args[0])) bad('only resolvectl dns/status is allowed');
      return;
    case 'command':
      if (args[0] !== '-v') bad('only command -v is allowed');
      return;
    default:
      return;
  }
}

/**
 * Throws when a shell command contains anything outside the read-only allow-list: unknown executables,
 * file redirection (only `>/dev/null` and `>&N` are allowed), sudo without -n or on a command outside
 * LINUX_SUDO_ALLOWED_COMMANDS, and state-changing sub-commands (systemctl start, ip addr add, ...).
 */
export function assertReadOnlyShellCommand(command: string): void {
  const violations: string[] = [];
  // Single-quoted text is never executed: blank it. Double quotes only group words: drop them, so
  // command substitutions inside "..." are still checked.
  let masked = command.replace(/'[^']*'/g, "''").replace(/"/g, ' ');
  for (const m of masked.matchAll(/>{1,2}\s*([^\s;|<>)]*)/g)) {
    if (m[1] !== '/dev/null' && !/^&\d$/.test(m[1])) violations.push(`output redirection to '${m[1] || '?'}'`);
  }
  if (/<</.test(masked)) violations.push('here-documents are not allowed');
  if (/\$\(\(/.test(masked)) violations.push('arithmetic expansion is not allowed');
  // Allowed redirections are not commands; removing them keeps '&' in '>&2' from looking like a separator.
  masked = masked.replace(/\d?>{1,2}\s*(&\d|\/dev\/null)/g, ' ');
  // Function definitions "name() {" become a plain group.
  masked = masked.replace(/\b[A-Za-z_]\w*\s*\(\)\s*\{/g, '{ ');
  // Command substitutions are checked as scripts of their own (innermost first); in the outer text they
  // become an opaque word, so a substitution in command position ("$(x) args") is refused.
  const scripts: string[] = [];
  let prev: string;
  do {
    prev = masked;
    masked = masked.replace(/\$\(([^()]*)\)/g, (_m, inner: string) => {
      scripts.push(inner);
      return 'SUBST';
    });
    masked = masked.replace(/`([^`]*)`/g, (_m, inner: string) => {
      scripts.push(inner);
      return 'SUBST';
    });
  } while (masked !== prev);
  scripts.push(masked);
  for (const script of scripts) {
    for (const piece of script.split(/\|\||&&|[;|&\n()]/)) {
      const words = piece.trim().split(/\s+/).filter((w) => w.length > 0);
      while (words.length && (SHELL_KEYWORDS.has(words[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))) words.shift();
      if (!words.length) continue;
      if (words[0] === 'for') continue; // "for VAR in WORDS": substitutions inside are checked separately
      checkSimpleCommand(words, violations);
    }
  }
  if (violations.length) throw new Error(`Discovery command is not read-only: ${[...new Set(violations)].join('; ')}`);
}

// ─── Command sections ─────────────────────────────────────────────────────────

interface SectionDef {
  id: string;
  cmd: string;
}

const HV_RE = HYPERV_GUEST_MODULES.join('|');
const EFI_SECUREBOOT_VAR = '/sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c';
/** lsblk column sets, newest first (MOUNTPOINTS/PATH need util-linux ≥ 2.37/2.33; -J needs ≥ 2.27). */
const LSBLK_COLS_FULL = 'NAME,KNAME,PATH,TYPE,SIZE,MODEL,SERIAL,WWN,TRAN,PTTYPE,PARTTYPE,FSTYPE,LABEL,MOUNTPOINTS,PKNAME,RM';
const LSBLK_COLS_MID = 'NAME,KNAME,TYPE,SIZE,MODEL,SERIAL,WWN,TRAN,PTTYPE,PARTTYPE,FSTYPE,LABEL,MOUNTPOINT,PKNAME,RM';
const LSBLK_COLS_MIN = 'NAME,KNAME,TYPE,SIZE,MODEL,FSTYPE,LABEL,MOUNTPOINT,PKNAME,RM';
const LVM_JSON = '--reportformat json --units b --nosuffix';

/** Probe batch: identity and OS family. Used by testConnection() and as the first step of discover(). */
export const LINUX_PROBE_SECTIONS: readonly SectionDef[] = [
  { id: 'uname', cmd: 'uname -s && uname -r && uname -m' },
  { id: 'id', cmd: 'id -u && id -un' },
  { id: 'hostname', cmd: 'hostname' },
  { id: 'hostname_f', cmd: 'hostname -f' },
  { id: 'os_release', cmd: 'cat /etc/os-release || cat /usr/lib/os-release' },
];

/** System batch: everything readable without elevation. */
export const LINUX_SYSTEM_SECTIONS: readonly SectionDef[] = [
  // Utilisation first, so our own commands do not skew the 1 s CPU sample.
  { id: 'util', cmd: "grep -E '^(cpu |btime )' /proc/stat && date -u +%s && sleep 1 && grep -E '^cpu ' /proc/stat" },
  { id: 'meminfo', cmd: 'cat /proc/meminfo' },
  { id: 'lscpu', cmd: 'lscpu -J || lscpu' },
  {
    id: 'dmi',
    cmd:
      'for f in sys_vendor product_name product_serial; do if [ -r /sys/class/dmi/id/$f ]; then printf \'%s=%s\\n\' "$f" "$(cat /sys/class/dmi/id/$f)"; ' +
      'elif [ -e /sys/class/dmi/id/$f ]; then printf \'%s!denied\\n\' "$f"; else printf \'%s!missing\\n\' "$f"; fi; done',
  },
  { id: 'virt', cmd: 'systemd-detect-virt --vm' },
  { id: 'efi', cmd: "if [ -d /sys/firmware/efi ]; then echo uefi; else echo bios; fi" },
  { id: 'sb_mokutil', cmd: 'mokutil --sb-state' },
  { id: 'sb_efivar', cmd: `od -An -t u1 ${EFI_SECUREBOOT_VAR}` },
  {
    id: 'tpm',
    cmd:
      'if [ -d /sys/class/tpm ]; then if [ -e /sys/class/tpm/tpm0 ]; then echo present; ' +
      'if [ -r /sys/class/tpm/tpm0/tpm_version_major ]; then printf \'major=%s\\n\' "$(cat /sys/class/tpm/tpm0/tpm_version_major)"; fi; ' +
      'if [ -e /sys/class/tpm/tpm0/caps ]; then echo caps; fi; if [ -e /dev/tpmrm0 ]; then echo tpmrm; fi; ' +
      'else echo absent; fi; else echo noclass; fi',
  },
  {
    id: 'lsblk',
    cmd: `lsblk -J -b -o ${LSBLK_COLS_FULL} || lsblk -J -b -o ${LSBLK_COLS_MID} || lsblk -P -b -o ${LSBLK_COLS_MID} || lsblk -P -b -o ${LSBLK_COLS_MIN}`,
  },
  {
    id: 'sysblock',
    cmd: 'for d in /sys/class/block/*; do printf \'%s %s %s\\n\' "${d##*/}" "$(cat $d/partition 2>/dev/null)" "$(cat $d/start 2>/dev/null)"; done',
  },
  { id: 'findmnt', cmd: 'findmnt -J -b -l -o SOURCE,TARGET,FSTYPE,SIZE,USED,AVAIL || df -P -B1 -T' },
  { id: 'mdstat', cmd: 'cat /proc/mdstat' },
  { id: 'lspci', cmd: 'lspci -vmm -k -D' },
  {
    id: 'pcisys',
    cmd:
      'for d in /sys/bus/pci/devices/*; do dr=; if [ -e $d/driver ]; then dr=$(readlink $d/driver); fi; ' +
      'printf \'%s %s %s %s %s\\n\' "${d##*/}" "$(cat $d/class)" "$(cat $d/vendor)" "$(cat $d/device)" "${dr##*/}"; done',
  },
  { id: 'ip_addr', cmd: 'ip -j -d addr show || ip -d addr show' },
  { id: 'ip_route', cmd: 'ip -j route show default || ip route show default' },
  { id: 'ip_route6', cmd: 'ip -j -6 route show default || ip -6 route show default' },
  {
    id: 'netsys',
    cmd:
      'for n in /sys/class/net/*; do dr=; dv=; if [ -e $n/device ]; then dv=$(readlink -f $n/device); if [ -e $n/device/driver ]; then dr=$(readlink $n/device/driver); fi; fi; ' +
      'printf \'%s|%s|%s|%s|%s|%s\\n\' "${n##*/}" "$(cat $n/speed 2>/dev/null)" "$(cat $n/operstate 2>/dev/null)" "$(cat $n/carrier 2>/dev/null)" "${dr##*/}" "${dv##*/}"; done',
  },
  { id: 'resolvectl', cmd: 'resolvectl dns' },
  { id: 'resolv_conf', cmd: 'cat /etc/resolv.conf' },
  { id: 'realm', cmd: 'realm list' },
  {
    id: 'adtools',
    cmd: 'for c in realm sssd winbindd adinfo; do command -v $c; done; if [ -d /etc/sssd ]; then echo /etc/sssd; fi; if [ -d /opt/pbis ]; then echo /opt/pbis; fi; true',
  },
  {
    id: 'services',
    cmd: 'systemctl list-units --type=service --all --output=json --no-pager || systemctl list-units --type=service --all --no-legend --no-pager --plain',
  },
  { id: 'unit_files', cmd: 'systemctl list-unit-files --type=service --no-legend --no-pager' },
  { id: 'hv_loaded', cmd: `grep -E '^(${HV_RE}) ' /proc/modules` },
  {
    id: 'hv_available',
    cmd:
      'm=/lib/modules/$(uname -r); if [ -r $m/modules.dep ]; then echo @DEP; cut -d: -f1 $m/modules.dep | grep -E ' +
      `'/(${HV_RE})\\.ko'; else echo @NODEP; fi; if [ -r $m/modules.builtin ]; then echo @BUILTIN; grep -E '/(${HV_RE})\\.ko' $m/modules.builtin; fi; true`,
  },
];

/** Section ids of the privileged batch; mdadm sections are `mdadm_<n>` in /proc/mdstat order. */
const PRIVILEGED_IDS = new Set(['dmidecode_serial', 'lvs', 'vgs', 'pvs']);
export function isPrivilegedSectionId(id: string): boolean {
  return PRIVILEGED_IDS.has(id) || /^mdadm_\d+$/.test(id);
}

const BATCH_PRELUDE = [
  'LC_ALL=C; export LC_ALL; LANG=C; export LANG',
  'PATH=$PATH:/usr/local/sbin:/usr/sbin:/sbin; export PATH',
  "pb(){ printf '@@PWT:B:%s@@\\n' \"$1\"; printf '@@PWT:B:%s@@\\n' \"$1\" >&2; }",
  "pe(){ printf '\\n@@PWT:E:%s:%s@@\\n' \"$1\" \"$2\"; printf '\\n@@PWT:E:%s@@\\n' \"$1\" >&2; }",
];

/** Builds one exec batch: prelude, then one line `pb ID; CMD; pe ID $?` per section. */
export function buildLinuxBatch(sections: readonly SectionDef[]): string {
  for (const s of sections) {
    if (!/^\w+$/.test(s.id) || /\n/.test(s.cmd)) throw new Error(`Invalid section '${s.id}'`);
    assertReadOnlyShellCommand(s.cmd);
  }
  const text = [...BATCH_PRELUDE, ...sections.map((s) => `pb ${s.id}; ${s.cmd}; pe ${s.id} $?`)].join('\n') + '\n';
  assertReadOnlyShellCommand(text);
  return text;
}

interface SectionResult {
  id: string;
  stdout: string;
  stderr: string;
  /** null when the end marker never arrived (shell aborted). */
  rc: number | null;
}

/** Splits batch output into sections using the marker lines. */
export function parseLinuxBatchOutput(stdout: string, stderr: string): Map<string, SectionResult> {
  const out = new Map<string, SectionResult>();
  const collect = (text: string, onSection: (id: string, body: string, rc: number | null) => void) => {
    let cur: string | null = null;
    let buf: string[] = [];
    for (const line of text.split('\n')) {
      const l = line.replace(/\r$/, '');
      const b = /^@@PWT:B:(\w+)@@$/.exec(l);
      const e = /^@@PWT:E:(\w+)(?::(\d+))?@@$/.exec(l);
      if (b) {
        if (cur) onSection(cur, buf.join('\n'), null);
        cur = b[1];
        buf = [];
      } else if (e && cur === e[1]) {
        // pe() prints a leading newline so markers always start a line; drop that one empty line.
        if (buf.length && buf[buf.length - 1] === '') buf.pop();
        onSection(cur, buf.join('\n'), e[2] !== undefined ? Number(e[2]) : null);
        cur = null;
        buf = [];
      } else if (cur) {
        buf.push(l);
      }
    }
    if (cur) onSection(cur, buf.join('\n'), null);
  };
  collect(stdout, (id, body, rc) => out.set(id, { id, stdout: body, stderr: '', rc }));
  collect(stderr, (id, body) => {
    const s = out.get(id) ?? { id, stdout: '', stderr: '', rc: null };
    s.stderr = body;
    out.set(id, s);
  });
  return out;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

function trimMessage(m: string, max = 300): string {
  const s = m.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function tryJson(text: string): Json | undefined {
  const t = text.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return undefined;
  try {
    return JSON.parse(t) as Json;
  } catch {
    return undefined;
  }
}

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function int(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function boolish(v: unknown): boolean | null {
  if (v === true || v === 1 || v === '1' || v === 'true') return true;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  return null;
}

function lines(text: string): string[] {
  return text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
}

/** DMI placeholders that vendors leave in unprogrammed fields: reported as null (not a value). */
const DMI_PLACEHOLDER =
  /^(to be filled by o\.?e\.?m\.?|default string|system (serial number|product name|manufacturer|version)|not specified|not applicable|not available|none|n\/a|o\.?e\.?m\.?|0+|0123456789|1234567890|unknown|chassis serial number|\.+|x+)$/i;

function dmiValue(v: string | null): string | null {
  if (v === null) return null;
  const s = v.trim();
  return s === '' || DMI_PLACEHOLDER.test(s) ? null : s;
}

const VIRT_PLATFORM: Record<string, string> = {
  microsoft: 'hyperv',
  vmware: 'vmware',
  kvm: 'kvm',
  qemu: 'kvm',
  xen: 'xen',
  oracle: 'virtualbox',
};

const ESP_GUID = 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b';
const CONTAINER_FS = new Set(['LVM2_member', 'linux_raid_member', 'crypto_LUKS', 'zfs_member', 'ddf_raid_member', 'isw_raid_member', 'bcache']);

/** Classifies a failed section into a contract gap reason. */
function gapReason(r: SectionResult | undefined): PhysicalCollectionGapReason {
  if (!r) return 'command-failed';
  const e = r.stderr;
  if (r.rc === 127 || /command not found|: not found$/im.test(e)) return 'command-missing';
  if (/^sudo: /m.test(e)) return 'insufficient-privileges';
  if (/permission denied|operation not permitted|must be (run as )?root|non-root|are you root|access denied|superuser/i.test(e)) return 'insufficient-privileges';
  return 'command-failed';
}

function firstErrorLine(r: SectionResult | undefined): string {
  if (!r) return 'no output (section did not run)';
  const l = lines(r.stderr).filter((x) => !/^\s*WARNING: Running as a non-root user/.test(x));
  return trimMessage(l[0] ?? (r.rc === null ? 'interrupted' : `exit code ${r.rc}`), 200);
}

/** Upper-case colon form 'AA:BB:CC:DD:EE:FF' (Lead Architect decision, M2); all-zero → null. */
export function normaliseMac(mac: string | null): string | null {
  if (!mac) return null;
  let hex = mac.trim().replace(/[:\-.]/g, '');
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0 || /^0+$/.test(hex)) return null;
  hex = hex.toUpperCase();
  return hex.match(/../g)!.join(':');
}

// ─── Raw device model (lsblk) ─────────────────────────────────────────────────

interface BlkDev {
  name: string;
  kname: string;
  path: string;
  type: string;
  size: number | null;
  model: string | null;
  serial: string | null;
  wwn: string | null;
  tran: string | null;
  pttype: string | null;
  parttype: string | null;
  fstype: string | null;
  label: string | null;
  mountpoints: string[];
  parents: Set<string>;
  rm: boolean | null;
}

interface BlkInfo {
  devs: Map<string, BlkDev>;
  /** Which columns the installed lsblk supported. */
  has: { serial: boolean; wwn: boolean; pttype: boolean; parttype: boolean; fstype: boolean; tran: boolean };
}

function isDmType(type: string): boolean {
  return type === 'lvm' || type === 'crypt' || type === 'dm' || type === 'mpath' || type.startsWith('dm');
}

function parseLsblk(text: string): BlkInfo | null {
  const devs = new Map<string, BlkDev>();
  const seenKeys = new Set<string>();
  const add = (raw: Record<string, unknown>, parent: string | null) => {
    for (const k of Object.keys(raw)) seenKeys.add(k.toLowerCase());
    const kname = str(raw.kname) ?? str(raw.name);
    const type = str(raw.type);
    if (!kname || !type) return null;
    const name = str(raw.name) ?? kname;
    let mps: string[] = [];
    if (Array.isArray(raw.mountpoints)) mps = raw.mountpoints.map((m) => str(m)).filter((m): m is string => !!m);
    else if (str(raw.mountpoint)) mps = [str(raw.mountpoint) as string];
    const pk = str(raw.pkname);
    const existing = devs.get(kname);
    const d: BlkDev = existing ?? {
      name,
      kname,
      path: str(raw.path) ?? (isDmType(type) ? `/dev/mapper/${name}` : `/dev/${kname}`),
      type,
      size: int(raw.size),
      model: str(raw.model),
      serial: str(raw.serial),
      wwn: str(raw.wwn),
      tran: str(raw.tran),
      pttype: str(raw.pttype),
      parttype: str(raw.parttype),
      fstype: str(raw.fstype),
      label: str(raw.label),
      mountpoints: [],
      parents: new Set<string>(),
      rm: boolish(raw.rm),
    };
    for (const m of mps) if (!d.mountpoints.includes(m)) d.mountpoints.push(m);
    if (parent) d.parents.add(parent);
    if (pk) d.parents.add(pk);
    devs.set(kname, d);
    return kname;
  };

  const json = tryJson(text);
  if (json !== undefined) {
    if (!isObj(json) || !Array.isArray(json.blockdevices)) return null;
    const walk = (list: Json[], parent: string | null) => {
      for (const x of list) {
        if (!isObj(x)) continue;
        const k = add(x, parent);
        if (k && Array.isArray(x.children)) walk(x.children, k);
      }
    };
    walk(json.blockdevices, null);
  } else {
    // `lsblk -P`: KEY="value" pairs, one device per line (a device with several parents repeats).
    let any = false;
    for (const line of lines(text)) {
      const rec: Record<string, unknown> = {};
      for (const m of line.matchAll(/([A-Z0-9_:%-]+)="((?:[^"\\]|\\.)*)"/g)) {
        rec[m[1].toLowerCase().replace(/[:%-]/g, '_')] = m[2].replace(/\\x([0-9a-f]{2})/gi, (_s, h) => String.fromCharCode(parseInt(h, 16)));
      }
      if (Object.keys(rec).length === 0) continue;
      any = true;
      add(rec, null);
    }
    if (!any) return null;
  }
  return {
    devs,
    has: {
      serial: seenKeys.has('serial'),
      wwn: seenKeys.has('wwn'),
      pttype: seenKeys.has('pttype'),
      parttype: seenKeys.has('parttype'),
      fstype: seenKeys.has('fstype'),
      tran: seenKeys.has('tran'),
    },
  };
}

interface MountRow {
  source: string;
  target: string;
  fstype: string | null;
  size: number | null;
  used: number | null;
  avail: number | null;
}

function parseMounts(text: string): MountRow[] | null {
  const json = tryJson(text);
  if (json !== undefined) {
    if (!isObj(json) || !Array.isArray(json.filesystems)) return null;
    const rows: MountRow[] = [];
    const walk = (list: Json[]) => {
      for (const x of list) {
        if (!isObj(x)) continue;
        const source = str(x.source);
        const target = str(x.target);
        if (source && target) rows.push({ source, target, fstype: str(x.fstype), size: int(x.size), used: int(x.used), avail: int(x.avail) });
        if (Array.isArray(x.children)) walk(x.children);
      }
    };
    walk(json.filesystems);
    return rows;
  }
  // df -P -B1 -T: Filesystem Type 1-blocks Used Available Capacity Mounted-on
  const ls = lines(text);
  if (!ls.length || !/^Filesystem\s+Type\s+/i.test(ls[0])) return null;
  return ls.slice(1).map((l) => {
    const p = l.split(/\s+/);
    return { source: p[0], fstype: str(p[1]), size: int(p[2]), used: int(p[3]), avail: int(p[4]), target: p.slice(6).join(' ') };
  });
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

const defaultFactory: SshClientFactory = () => new Client() as unknown as SshClientLike;

interface Session {
  client: SshClientLike;
  fingerprint: string;
  host: string;
  /** Set when the connection drops; pending execs reject with it. */
  lost: Error | null;
  onLost: Array<(e: Error) => void>;
}

interface Probe {
  sysname: string | null;
  kernel: string | null;
  machine: string | null;
  uid: number | null;
  user: string | null;
  hostnameRaw: string | null;
  fqdnRaw: string | null;
  osRelease: Record<string, string>;
}

export class LinuxInventoryAdapter {
  private readonly opts: LinuxInventoryAdapterOptions;
  private observedFingerprint: string | null = null;

  constructor(options: LinuxInventoryAdapterOptions) {
    this.opts = options;
  }

  /** Host key fingerprint observed during the last connection attempt (null before any handshake). */
  get lastHostKeyFingerprint(): string | null {
    return this.observedFingerprint;
  }

  private get connectTimeoutMs(): number {
    return this.opts.connectTimeoutMs ?? this.opts.credentials.timeout ?? 30_000;
  }

  private get commandTimeoutMs(): number {
    return this.opts.commandTimeoutMs ?? 120_000;
  }

  private scrub(msg: string): string {
    let m = msg;
    for (const secret of [this.opts.credentials.password, this.opts.credentials.passphrase]) {
      if (secret) m = m.split(secret).join('***');
    }
    return trimMessage(m, 500);
  }

  // ─── Transport ──────────────────────────────────────────────────────────────

  private async connect(): Promise<Session> {
    const host = this.opts.host;
    const target = await resolveAllowedTarget(host, { resolver: this.opts.resolver, allowLoopback: this.opts.allowLoopback });
    const ip = target.resolvedIps[0];
    const creds = this.opts.credentials;
    const expected = this.opts.expectedHostKeyFingerprint ? normaliseFingerprint(this.opts.expectedHostKeyFingerprint) : null;
    this.observedFingerprint = null;
    let mismatch = false;

    const config: ConnectConfig = {
      host: ip,
      port: this.opts.port ?? creds.port ?? 22,
      username: creds.username,
      readyTimeout: this.connectTimeoutMs,
      tryKeyboard: false,
      // Called by ssh2 during key exchange, before any authentication request is sent (ADR-013).
      hostVerifier: (key: Buffer): boolean => {
        const fp = sshHostKeyFingerprint(key);
        this.observedFingerprint = fp;
        if (expected && fp !== expected) {
          mismatch = true;
          return false;
        }
        return true;
      },
    };
    // Exactly one authentication method, tried once.
    if (creds.privateKey) {
      config.privateKey = creds.privateKey;
      if (creds.passphrase) config.passphrase = creds.passphrase;
      config.authHandler = ['publickey'];
    } else if (creds.password !== undefined) {
      config.password = creds.password;
      config.authHandler = ['password'];
    } else {
      throw new DiscoveryAuthError('No SSH password or private key configured for this credential', host);
    }

    const client = (this.opts.clientFactory ?? defaultFactory)();
    const session: Session = { client, fingerprint: '', host, lost: null, onLost: [] };

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const guard = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          client.destroy?.();
        } catch {
          /* ignore */
        }
        reject(new DiscoveryTimeoutError(`SSH connection to ${host} timed out after ${this.connectTimeoutMs} ms`, host, this.connectTimeoutMs));
      }, this.connectTimeoutMs + Math.min(5_000, this.connectTimeoutMs)); // backstop if ssh2's readyTimeout never fires
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        reject(err);
      };
      client.on('ready', () => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        resolve();
      });
      client.on('error', (err) => {
        if (!settled) {
          fail(this.mapTransportError(err, mismatch, expected));
          return;
        }
        const e = new DiscoveryConnectionError(`SSH connection to ${host} failed: ${this.scrub(err.message)}`, host);
        session.lost = e;
        session.onLost.splice(0).forEach((cb) => cb(e));
      });
      const onClose = () => {
        if (!settled) {
          fail(mismatch ? this.mapTransportError(new Error('closed'), true, expected) : new DiscoveryConnectionError(`SSH connection to ${host} closed during handshake`, host));
          return;
        }
        const e = session.lost ?? new DiscoveryConnectionError(`SSH connection to ${host} closed unexpectedly`, host);
        session.lost = e;
        session.onLost.splice(0).forEach((cb) => cb(e));
      };
      client.on('close', onClose);
      try {
        client.connect(config);
      } catch (err) {
        // ssh2 throws synchronously for unusable keys (e.g. encrypted key without passphrase).
        fail(new DiscoveryAuthError(`SSH private key could not be used: ${this.scrub((err as Error).message)}`, host, err));
      }
    });

    session.fingerprint = this.observedFingerprint ?? '';
    if (!this.observedFingerprint) {
      this.close(session);
      throw new DiscoveryConnectionError(`SSH server ${host} completed the handshake without presenting a host key`, host);
    }
    return session;
  }

  private mapTransportError(err: Error & { level?: string; code?: string }, mismatch: boolean, expected: string | null): Error {
    const host = this.opts.host;
    if (mismatch) {
      return new DiscoveryHostKeyMismatchError(
        `SSH host key of ${host} does not match the pinned fingerprint (expected ${expected}, observed ${this.observedFingerprint}). ` +
          'The connection was aborted before authentication; no credentials were sent.',
        host,
        this.observedFingerprint,
      );
    }
    const msg = this.scrub(err.message ?? String(err));
    if (err.level === 'client-authentication' || /All configured authentication methods failed|authentication failed/i.test(msg)) {
      return new DiscoveryAuthError(`SSH authentication to ${host} failed: ${msg}`, host, err);
    }
    if (err.level === 'client-timeout' || err.code === 'ETIMEDOUT' || /timed out/i.test(msg)) {
      return new DiscoveryTimeoutError(`SSH connection to ${host} timed out: ${msg}`, host, this.connectTimeoutMs);
    }
    return new DiscoveryConnectionError(`SSH connection to ${host} failed: ${msg}`, host, err);
  }

  private close(session: Session): void {
    try {
      session.client.end();
    } catch {
      /* ignore */
    }
  }

  /** Runs one batch. Resolves with raw stdout/stderr; throws typed errors for transport problems. */
  private execBatch(session: Session, script: string): Promise<{ stdout: string; stderr: string }> {
    const host = this.opts.host;
    const timeoutMs = this.commandTimeoutMs;
    assertReadOnlyShellCommand(script);
    if (session.lost) return Promise.reject(session.lost);
    return new Promise((resolve, reject) => {
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let done = false;
      let channel: SshExecChannelLike | null = null;
      const finish = (e: Error | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (e) reject(e);
        else resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
      };
      const timer = setTimeout(() => {
        try {
          channel?.close?.();
        } catch {
          /* ignore */
        }
        finish(new DiscoveryTimeoutError(`Inventory commands on ${host} did not finish within ${timeoutMs} ms`, host, timeoutMs));
      }, timeoutMs);
      session.onLost.push((e) => finish(e));
      const toBuf = (c: Buffer | string) => (typeof c === 'string' ? Buffer.from(c, 'utf8') : c);
      try {
        session.client.exec(script, { pty: false }, (e, ch) => {
          if (e) {
            finish(new DiscoveryConnectionError(`SSH exec on ${host} failed: ${this.scrub(e.message)}`, host, e));
            return;
          }
          channel = ch;
          ch.on('data', (c: Buffer | string) => out.push(toBuf(c)));
          ch.stderr.on('data', (c: Buffer | string) => err.push(toBuf(c)));
          ch.on('close', () => finish(null));
          // Close stdin: nothing we run may wait for input.
          ch.end();
        });
      } catch (e) {
        finish(new DiscoveryConnectionError(`SSH exec on ${host} failed: ${this.scrub((e as Error).message)}`, host, e));
      }
    });
  }

  private async runSections(session: Session, sections: readonly SectionDef[], raw: string[]): Promise<Map<string, SectionResult>> {
    const res = await this.execBatch(session, buildLinuxBatch(sections));
    raw.push(res.stdout, res.stderr);
    return parseLinuxBatchOutput(res.stdout, res.stderr);
  }

  // ─── Probe ──────────────────────────────────────────────────────────────────

  private parseProbe(s: Map<string, SectionResult>): Probe {
    if (s.size === 0) {
      throw new DiscoveryUnsupportedOsError(
        `${this.opts.host} did not run the POSIX inventory commands (no section markers in the output); the host is not Linux or its login shell is not POSIX-compatible`,
        this.opts.host,
      );
    }
    const u = s.get('uname');
    const ul = u && u.rc === 0 ? lines(u.stdout) : [];
    const sysname = ul[0]?.trim() ?? null;
    if (sysname !== 'Linux') {
      throw new DiscoveryUnsupportedOsError(`${this.opts.host} reports operating system '${sysname ?? 'unknown'}' (uname -s); only Linux is supported`, this.opts.host);
    }
    const idr = s.get('id');
    const il = idr && idr.rc === 0 ? lines(idr.stdout) : [];
    const os: Record<string, string> = {};
    const osr = s.get('os_release');
    if (osr && osr.rc === 0) {
      for (const l of lines(osr.stdout)) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
        if (m) os[m[1]] = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').replace(/\\(["$`\\])/g, '$1');
      }
    }
    const h = s.get('hostname');
    const hf = s.get('hostname_f');
    return {
      sysname,
      kernel: str(ul[1]),
      machine: str(ul[2]),
      uid: il[0] !== undefined && /^\d+$/.test(il[0].trim()) ? Number(il[0].trim()) : null,
      user: str(il[1]),
      hostnameRaw: h && h.rc === 0 ? str(lines(h.stdout)[0]) : null,
      fqdnRaw: hf && hf.rc === 0 ? str(lines(hf.stdout)[0]) : null,
      osRelease: os,
    };
  }

  private osName(p: Probe): string | null {
    const o = p.osRelease;
    return str(o.PRETTY_NAME) ?? (o.NAME ? `${o.NAME}${o.VERSION ? ' ' + o.VERSION : ''}` : null);
  }

  private hostNames(p: Probe): { hostname: string | null; fqdn: string | null } {
    const bad = (x: string | null) => !x || /^localhost(\.localdomain)?$|^localhost6/i.test(x) || x === '(none)';
    const raw = bad(p.hostnameRaw) ? null : p.hostnameRaw;
    const hostname = raw ? raw.split('.')[0] : null;
    let fqdn: string | null = null;
    if (!bad(p.fqdnRaw) && p.fqdnRaw!.includes('.')) fqdn = p.fqdnRaw;
    else if (raw && raw.includes('.')) fqdn = raw;
    return { hostname, fqdn };
  }

  private sudoPrefix(p: Probe): string {
    return this.opts.useSudo && p.uid !== 0 ? 'sudo -n ' : '';
  }

  // ─── Public API ─────────────────────────────────────────────────────────────

  /**
   * Connects (target policy, host key check, one auth attempt), runs the read-only probe and reports
   * identity and privilege. Throws the same typed errors as discover(); on host-key-mismatch the
   * observed fingerprint is on the error (`observedFingerprint`) and on `lastHostKeyFingerprint`.
   */
  async testConnection(): Promise<LinuxTestConnectionResult> {
    let session: Session | null = null;
    try {
      session = await this.connect();
      const probe = this.parseProbe(await this.runSections(session, LINUX_PROBE_SECTIONS, []));
      let elevated: boolean | null = probe.uid === null ? null : probe.uid === 0;
      if (probe.uid !== null && probe.uid !== 0) {
        if (!this.opts.useSudo) elevated = false;
        else {
          const r = (await this.runSections(session, [{ id: 'sudo_check', cmd: 'sudo -n dmidecode --version' }], [])).get('sudo_check');
          elevated = r && r.rc === 0 ? true : r && gapReason(r) === 'insufficient-privileges' ? false : null;
        }
      }
      return { hostname: this.hostNames(probe).hostname, osName: this.osName(probe), elevated, hostKeyFingerprint: session.fingerprint };
    } catch (err) {
      throw this.typed(err);
    } finally {
      if (session) this.close(session);
    }
  }

  private typed(err: unknown): Error {
    if (discoveryErrorTypeOf(err) !== 'unknown') return err as Error;
    const msg = this.scrub(err instanceof Error ? err.message : String(err));
    return new DiscoveryConnectionError(msg, this.opts.host, err);
  }

  /**
   * Full read-only inventory. Returns the frozen M2 contract object. Throws DiscoveryConnectionError
   * (incl. target policy), DiscoveryAuthError, DiscoveryTimeoutError, DiscoveryHostKeyMismatchError,
   * DiscoveryUnsupportedOsError or DiscoveryParseError. Missing tools or privileges never throw: they
   * become null values plus warnings. The observed host key is available as `lastHostKeyFingerprint`.
   */
  async discover(): Promise<PhysicalDiscoveryResultV1> {
    const raw: string[] = [];
    let session: Session | null = null;
    let probe: Probe;
    let sys: Map<string, SectionResult>;
    let priv: Map<string, SectionResult>;
    const privileged: SectionDef[] = [];
    try {
      session = await this.connect();
      probe = this.parseProbe(await this.runSections(session, LINUX_PROBE_SECTIONS, raw));
      sys = await this.runSections(session, LINUX_SYSTEM_SECTIONS, raw);

      // Privileged batch: built after the system batch (needs md array names and whether the serial was readable).
      const sp = this.sudoPrefix(probe);
      const dmi = this.parseDmi(sys.get('dmi'));
      if (dmi.product_serial === undefined) privileged.push({ id: 'dmidecode_serial', cmd: `${sp}dmidecode -s system-serial-number` });
      privileged.push({ id: 'lvs', cmd: `${sp}lvs ${LVM_JSON} -o lv_name,vg_name,lv_size` });
      privileged.push({ id: 'vgs', cmd: `${sp}vgs ${LVM_JSON} -o vg_name,vg_size,vg_free` });
      privileged.push({ id: 'pvs', cmd: `${sp}pvs ${LVM_JSON} -o pv_name,vg_name` });
      this.parseMdstat(sys.get('mdstat')).forEach((a, i) => privileged.push({ id: `mdadm_${i}`, cmd: `${sp}mdadm --detail ${a.name}` }));
      priv = await this.runSections(session, privileged, raw);
    } catch (err) {
      throw this.typed(err);
    } finally {
      if (session) this.close(session);
    }

    const hash = createHash('sha256');
    for (const r of raw) hash.update(r, 'utf8');
    return this.assemble(probe, sys, priv, hash.digest('hex'));
  }

  // ─── Mapping ────────────────────────────────────────────────────────────────

  private assemble(probe: Probe, sys: Map<string, SectionResult>, priv: Map<string, SectionResult>, rawOutputSha256: string): PhysicalDiscoveryResultV1 {
    const warnings: PhysicalDiscoveryWarning[] = [];
    const warn = (section: string, ref: string | null, reason: PhysicalCollectionGapReason, message: string) =>
      warnings.push({ section, ref, reason, message: trimMessage(message) });
    const sudoUsed = this.sudoPrefix(probe) !== '';
    const privWarn = (section: string, ref: string | null, what: string, r: SectionResult | undefined) => {
      const reason = gapReason(r);
      const hint =
        reason === 'insufficient-privileges'
          ? sudoUsed
            ? ' (sudo -n was refused; grant passwordless sudo for this command or run discovery as root)'
            : ' (needs root; enable useSudo with passwordless sudo for this command)'
          : '';
      warn(section, ref, reason, `${what}: ${firstErrorLine(r)}${hint}`);
    };

    // OS
    const names = this.hostNames(probe);
    const domainInfo = this.mapDomain(sys, warn);
    const util = this.mapUtilisation(sys, warn);
    const os: PhysicalOsV1 = {
      family: 'linux',
      name: this.osName(probe),
      version: str(probe.osRelease.VERSION_ID),
      build: null,
      distributionId: str(probe.osRelease.ID),
      kernelVersion: probe.kernel,
      hostname: names.hostname,
      fqdn: names.fqdn,
      domain: domainInfo.domain,
      domainJoined: domainInfo.joined,
      lastBootAt: util.bootAt,
      installedAt: null,
    };
    if (!os.name) warn('os', null, gapReason(undefined), '/etc/os-release could not be read; OS name unknown');

    // Hardware / firmware
    const hardware = this.mapHardware(probe, sys, priv, warn, privWarn);
    const firmware = this.mapFirmware(sys, warn);

    // Storage
    const blk = this.mapStorage(sys, priv, firmware.bootMode, warn, privWarn);

    // Network, services, Hyper-V modules
    const nics = this.mapNics(sys, warn);
    const services = this.mapServices(sys, warn);
    const hv = this.mapHvModules(sys, warn);

    // Who we ran as.
    let elevated: boolean | null = probe.uid === null ? null : probe.uid === 0;
    if (probe.uid !== null && probe.uid !== 0 && this.opts.useSudo) {
      const results = [...priv.values()];
      if (results.some((r) => gapReason(r) === 'insufficient-privileges' && /^sudo: /m.test(r.stderr))) elevated = false;
      else if (results.some((r) => r.rc === 0)) elevated = true;
      else elevated = null;
    } else if (probe.uid !== null && probe.uid !== 0) {
      elevated = false;
    }
    if (probe.uid === null) warn('os', null, 'command-failed', 'id -u could not be read; privilege level unknown');

    return {
      schemaVersion: 1,
      scriptVersion: LINUX_INVENTORY_SCRIPT_VERSION,
      os,
      hardware,
      firmware,
      disks: blk.disks,
      volumes: blk.volumes,
      lvm: blk.lvm,
      softwareRaid: blk.raid,
      storageControllers: this.mapControllers(sys, warn),
      nics,
      services,
      installedFeatures: null,
      hypervGuestSupport: hv,
      utilisation: util.sample,
      collectedAs: { user: probe.user, elevated },
      warnings,
      rawOutputSha256,
    };
  }

  // — OS helpers —

  private mapDomain(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): { domain: string | null; joined: boolean | null } {
    const realm = sys.get('realm');
    if (realm && realm.rc === 0) {
      // realm list: blocks starting with the realm name, with "  domain-name: x" and "  configured: kerberos-member".
      let domain: string | null = null;
      let joined = false;
      let current: string | null = null;
      for (const l of realm.stdout.split('\n')) {
        if (/^\S/.test(l)) current = l.trim();
        const dn = /^\s+domain-name:\s*(\S+)/.exec(l);
        const cf = /^\s+configured:\s*(\S+)/.exec(l);
        if (dn && !domain) domain = dn[1];
        if (cf && cf[1] !== 'no') {
          joined = true;
          if (!domain) domain = current;
        }
      }
      return { domain: joined ? domain : null, joined };
    }
    const tools = sys.get('adtools');
    if (tools && tools.rc === 0) {
      const found = lines(tools.stdout);
      if (found.length === 0) return { domain: null, joined: false }; // no realmd/sssd/winbind/Centrify/PBIS installed
      warn('os', 'domain', 'command-missing', `AD client software present (${found.map((f) => f.split('/').pop()).join(', ')}) but realm is not available; domain membership unknown`);
      return { domain: null, joined: null };
    }
    warn('os', 'domain', 'command-failed', 'Domain membership could not be determined');
    return { domain: null, joined: null };
  }

  private mapUtilisation(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): { sample: PhysicalUtilisationV1 | null; bootAt: string | null } {
    const r = sys.get('util');
    const mem = this.parseMeminfo(sys.get('meminfo'));
    let bootAt: string | null = null;
    if (!r || r.rc !== 0) {
      warn('utilisation', null, gapReason(r), `CPU sample could not be taken: ${firstErrorLine(r)}`);
      return { sample: null, bootAt };
    }
    const ls = lines(r.stdout);
    const cpuLines = ls.filter((l) => /^cpu\s/.test(l)).map((l) => l.trim().split(/\s+/).slice(1).map(Number));
    const btime = ls.find((l) => l.startsWith('btime '));
    if (btime) {
      const n = Number(btime.split(/\s+/)[1]);
      if (Number.isFinite(n) && n > 0) bootAt = new Date(n * 1000).toISOString();
    }
    const epochLine = ls.find((l) => /^\d{9,}$/.test(l.trim()));
    const sampledAt = epochLine ? new Date(Number(epochLine.trim()) * 1000).toISOString() : new Date().toISOString();
    let cpu: number | null = null;
    if (cpuLines.length >= 2 && cpuLines.every((c) => c.length >= 4 && c.every(Number.isFinite))) {
      const [a, b] = cpuLines;
      // user nice system idle iowait irq softirq steal (guest columns are already in user/nice)
      const tot = (c: number[]) => c.slice(0, 8).reduce((x, y) => x + y, 0);
      const idle = (c: number[]) => c[3] + (c[4] ?? 0);
      const dt = tot(b) - tot(a);
      if (dt > 0) cpu = Math.round(Math.min(100, Math.max(0, (1 - (idle(b) - idle(a)) / dt) * 100)) * 10) / 10;
    }
    if (cpu === null) warn('utilisation', 'cpu', 'command-failed', 'CPU load could not be computed from /proc/stat');
    let used: number | null = null;
    if (mem.total !== null && mem.available !== null) used = mem.total - mem.available;
    else warn('utilisation', 'memory', 'command-failed', 'MemAvailable not present in /proc/meminfo; memory use unknown');
    return { sample: { sampledAt, cpuLoadPercent: cpu, memoryUsedBytes: used }, bootAt };
  }

  private parseMeminfo(r: SectionResult | undefined): { total: number | null; available: number | null } {
    const out = { total: null as number | null, available: null as number | null };
    if (!r || r.rc !== 0) return out;
    for (const l of lines(r.stdout)) {
      const m = /^(MemTotal|MemAvailable):\s+(\d+)\s*kB/i.exec(l);
      if (m) out[m[1] === 'MemTotal' ? 'total' : 'available'] = Number(m[2]) * 1024;
    }
    return out;
  }

  // — Hardware —

  /** product_serial etc.: value, `undefined` when unreadable (denied), null when missing/empty/placeholder. */
  private parseDmi(r: SectionResult | undefined): Record<string, string | null | undefined> {
    const out: Record<string, string | null | undefined> = { sys_vendor: null, product_name: null, product_serial: null };
    if (!r || r.rc !== 0) return { sys_vendor: undefined, product_name: undefined, product_serial: undefined };
    for (const l of r.stdout.split('\n')) {
      const v = /^(\w+)=(.*)$/.exec(l);
      const d = /^(\w+)!denied$/.exec(l);
      if (v) out[v[1]] = dmiValue(v[2]);
      else if (d) out[d[1]] = undefined;
    }
    return out;
  }

  private parseLscpu(r: SectionResult | undefined): Record<string, string> | null {
    if (!r || r.rc !== 0) return null;
    const out: Record<string, string> = {};
    const json = tryJson(r.stdout);
    if (json !== undefined) {
      if (!isObj(json) || !Array.isArray(json.lscpu)) return null;
      const walk = (list: Json[]) => {
        for (const x of list) {
          if (!isObj(x)) continue;
          const f = str(x.field);
          if (f) out[f.replace(/:$/, '')] ??= str(x.data) ?? '';
          if (Array.isArray(x.children)) walk(x.children);
        }
      };
      walk(json.lscpu);
    } else {
      for (const l of lines(r.stdout)) {
        const m = /^([^:]+):\s*(.*)$/.exec(l);
        if (m) out[m[1].trim()] ??= m[2].trim();
      }
    }
    return Object.keys(out).length ? out : null;
  }

  private mapHardware(
    probe: Probe,
    sys: Map<string, SectionResult>,
    priv: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
    privWarn: (s: string, r: string | null, what: string, res: SectionResult | undefined) => void,
  ): PhysicalHardwareV1 {
    const dmiR = sys.get('dmi');
    const dmi = this.parseDmi(dmiR);
    if (!dmiR || dmiR.rc !== 0) warn('hardware', null, gapReason(dmiR), `DMI data (/sys/class/dmi/id) could not be read: ${firstErrorLine(dmiR)}`);
    let serial: string | null = dmi.product_serial ?? null;
    if (dmi.product_serial === undefined) {
      const d = priv.get('dmidecode_serial');
      if (d && d.rc === 0) serial = dmiValue(lines(d.stdout).filter((l) => !l.startsWith('#'))[0] ?? null);
      else privWarn('hardware', 'serialNumber', 'System serial number could not be read', d);
    }

    const cpu = this.parseLscpu(sys.get('lscpu'));
    if (!cpu) warn('hardware', 'cpu', gapReason(sys.get('lscpu')), `lscpu failed: ${firstErrorLine(sys.get('lscpu'))}`);
    const sockets = cpu ? int(cpu['Socket(s)']) : null;
    const perSocket = cpu ? int(cpu['Core(s) per socket']) : null;
    const logical = cpu ? int(cpu['CPU(s)']) : null;
    const mem = this.parseMeminfo(sys.get('meminfo'));
    if (mem.total === null) warn('hardware', 'memory', gapReason(sys.get('meminfo')), '/proc/meminfo could not be read');

    // Virtualisation
    let isVirtual: boolean | null = null;
    let platform: string | null = null;
    const v = sys.get('virt');
    const vOut = v ? lines(v.stdout)[0]?.trim() ?? '' : '';
    if (v && (v.rc === 0 || v.rc === 1) && vOut) {
      isVirtual = vOut !== 'none';
      platform = isVirtual ? VIRT_PLATFORM[vOut] ?? vOut : null;
    } else {
      const vendor = (dmi.sys_vendor ?? '').toLowerCase();
      const product = (dmi.product_name ?? '').toLowerCase();
      const hyp = (cpu?.['Hypervisor vendor'] ?? '').toLowerCase();
      const guess =
        vendor.includes('qemu') || hyp === 'kvm' ? 'kvm'
        : vendor.includes('vmware') || hyp === 'vmware' ? 'vmware'
        : (vendor.includes('microsoft') && product.includes('virtual')) || hyp === 'microsoft' ? 'hyperv'
        : vendor.includes('xen') || hyp === 'xen' ? 'xen'
        : vendor.includes('innotek') ? 'virtualbox'
        : null;
      if (guess) {
        isVirtual = true;
        platform = guess;
      } else {
        warn('hardware', 'isVirtual', gapReason(v), `systemd-detect-virt unavailable (${firstErrorLine(v)}); virtualisation could not be determined`);
      }
    }

    const m = probe.machine;
    const arch = m === 'x86_64' || m === 'amd64' ? 'x64' : m === 'aarch64' || m === 'arm64' ? 'arm64' : m && /^i[3-6]86$/.test(m) ? 'x86' : m;
    return {
      manufacturer: dmi.sys_vendor ?? null,
      model: dmi.product_name ?? null,
      serialNumber: serial,
      isVirtual,
      virtualPlatform: platform,
      cpuModel: cpu ? str(cpu['Model name']) : null,
      cpuSockets: sockets,
      cpuCores: sockets !== null && perSocket !== null ? sockets * perSocket : null,
      cpuLogicalProcessors: logical,
      memoryBytes: mem.total,
      architecture: arch,
    };
  }

  private mapFirmware(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): PhysicalFirmwareV1 {
    const e = sys.get('efi');
    const mode = e && e.rc === 0 ? lines(e.stdout)[0]?.trim() : undefined;
    const bootMode: PhysicalBootMode = mode === 'uefi' ? 'uefi' : mode === 'bios' ? 'bios' : 'unknown';
    if (bootMode === 'unknown') warn('firmware', 'bootMode', gapReason(e), 'Boot mode could not be determined');

    let secureBootEnabled: boolean | null = null;
    if (bootMode === 'bios') secureBootEnabled = false;
    else if (bootMode === 'uefi') {
      const mk = sys.get('sb_mokutil');
      const text = mk ? `${mk.stdout}\n${mk.stderr}` : '';
      if (mk && /SecureBoot enabled/i.test(text)) secureBootEnabled = true;
      else if (mk && /SecureBoot disabled/i.test(text)) secureBootEnabled = false;
      else {
        const ev = sys.get('sb_efivar');
        const bytes = ev && ev.rc === 0 ? ev.stdout.trim().split(/\s+/).map(Number).filter(Number.isFinite) : [];
        // efivarfs: 4 attribute bytes, then the 1-byte value.
        if (bytes.length >= 5) secureBootEnabled = bytes[4] === 1;
        else warn('firmware', 'secureBoot', gapReason(ev), `Secure Boot state could not be read (mokutil: ${firstErrorLine(mk)}; efivar: ${firstErrorLine(ev)})`);
      }
    }

    let tpmPresent: boolean | null = null;
    let tpmVersion: string | null = null;
    const t = sys.get('tpm');
    const tl = t && t.rc !== null ? lines(t.stdout).map((x) => x.trim()) : [];
    if (tl.includes('present')) {
      tpmPresent = true;
      const major = tl.find((x) => x.startsWith('major='))?.slice(6);
      if (major === '2') tpmVersion = '2.0';
      else if (major === '1') tpmVersion = '1.2';
      else if (tl.includes('tpmrm')) tpmVersion = '2.0';
      else if (tl.includes('caps')) tpmVersion = '1.2';
      else warn('tpm', 'tpmVersion', 'command-failed', 'TPM present but its version could not be read');
    } else if (tl.includes('absent')) {
      tpmPresent = false;
    } else {
      warn('tpm', null, tl.includes('noclass') ? 'command-failed' : gapReason(t), 'TPM state unknown (/sys/class/tpm not available: TPM driver not loaded)');
    }
    return { bootMode, secureBootEnabled, tpmPresent, tpmVersion };
  }

  // — Storage —

  private parseMdstat(r: SectionResult | undefined): PhysicalSoftwareRaidV1[] {
    if (!r || r.rc !== 0) return [];
    const out: PhysicalSoftwareRaidV1[] = [];
    const ls = r.stdout.split('\n');
    for (let i = 0; i < ls.length; i++) {
      const m = /^(md[\w/.-]*)\s*:\s*(active|inactive)(?:\s+\((?:auto-)?read-only\))?\s+(.*)$/.exec(ls[i].trim());
      if (!m) continue;
      const tokens = m[3].trim().split(/\s+/);
      const level = tokens[0] && !/\[\d+\]/.test(tokens[0]) ? tokens.shift()! : null;
      const members = tokens.filter((x) => /\[\d+\]/.test(x)).map((x) => `/dev/${x.replace(/\[\d+\].*$/, '')}`);
      const status = ls[i + 1] ?? '';
      const degraded = /\[[U_]*_[U_]*\]/.test(status);
      out.push({ name: `/dev/${m[1]}`, level, state: m[2] + (degraded ? ', degraded' : ''), memberDevices: members });
    }
    return out;
  }

  private mapStorage(
    sys: Map<string, SectionResult>,
    priv: Map<string, SectionResult>,
    bootMode: PhysicalBootMode,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
    privWarn: (s: string, r: string | null, what: string, res: SectionResult | undefined) => void,
  ): { disks: PhysicalDiskV1[]; volumes: PhysicalVolumeV1[]; lvm: PhysicalLvmV1 | null; raid: PhysicalSoftwareRaidV1[] } {
    // Software RAID (/proc/mdstat is world-readable; mdadm --detail adds the precise state).
    const mdR = sys.get('mdstat');
    const raid = this.parseMdstat(mdR);
    if (mdR && mdR.rc !== 0 && !/No such file/i.test(mdR.stderr)) warn('raid', null, gapReason(mdR), `/proc/mdstat could not be read: ${firstErrorLine(mdR)}`);
    raid.forEach((a, i) => {
      const d = priv.get(`mdadm_${i}`);
      if (d && d.rc === 0) {
        const st = /^\s*State\s*:\s*(.+)$/m.exec(d.stdout);
        const lv = /^\s*Raid Level\s*:\s*(\S+)/m.exec(d.stdout);
        if (st) a.state = st[1].trim().toLowerCase();
        if (lv && !a.level) a.level = lv[1].trim();
      } else {
        privWarn('raid', a.name, `mdadm --detail ${a.name} failed (state from /proc/mdstat)`, d);
      }
    });

    const lsR = sys.get('lsblk');
    const blk = lsR && lsR.rc === 0 ? parseLsblk(lsR.stdout) : null;
    if (!blk) {
      if (lsR && lsR.rc === 0) throw new DiscoveryParseError(`lsblk output on ${this.opts.host} could not be parsed`);
      warn('disks', null, gapReason(lsR), `lsblk failed; disks and volumes not collected: ${firstErrorLine(lsR)}`);
      return { disks: [], volumes: [], lvm: this.mapLvm(null, priv, privWarn), raid };
    }
    const devs = blk.devs;

    // Partition numbers and offsets from sysfs (works with every lsblk version).
    const sysblock = new Map<string, { partition: number | null; start: number | null }>();
    const sb = sys.get('sysblock');
    if (sb && sb.rc === 0) {
      for (const l of lines(sb.stdout)) {
        const [k, p, s] = l.trim().split(/\s+/);
        sysblock.set(k, { partition: int(p), start: int(s) });
      }
    }

    const mountsR = sys.get('findmnt');
    const mounts = mountsR && mountsR.rc === 0 ? parseMounts(mountsR.stdout) : null;
    if (!mounts) warn('volumes', null, gapReason(mountsR), `findmnt/df failed; free space unknown: ${firstErrorLine(mountsR)}`);

    // Resolve a mount source to a device.
    const byPath = new Map<string, BlkDev>();
    for (const d of devs.values()) {
      byPath.set(d.path, d);
      byPath.set(`/dev/${d.kname}`, d);
      if (isDmType(d.type)) byPath.set(`/dev/mapper/${d.name}`, d);
    }
    const mountsByDev = new Map<string, MountRow[]>();
    for (const m of mounts ?? []) {
      const src = m.source.replace(/\[.*\]$/, '');
      let d = byPath.get(src);
      if (!d) {
        const lvm = /^\/dev\/([^/]+)\/([^/]+)$/.exec(src); // /dev/vg/lv
        if (lvm) d = byPath.get(`/dev/mapper/${lvm[1].replace(/-/g, '--')}-${lvm[2].replace(/-/g, '--')}`);
      }
      if (!d) continue;
      const list = mountsByDev.get(d.kname) ?? [];
      list.push(m);
      mountsByDev.set(d.kname, list);
      if (!d.mountpoints.includes(m.target)) d.mountpoints.push(m.target);
    }

    const children = new Map<string, string[]>();
    for (const d of devs.values()) for (const p of d.parents) children.set(p, [...(children.get(p) ?? []), d.kname]);
    const ancestors = (k: string): Set<string> => {
      const seen = new Set<string>();
      const stack = [k];
      while (stack.length) {
        const x = stack.pop()!;
        if (seen.has(x)) continue;
        seen.add(x);
        for (const p of devs.get(x)?.parents ?? []) stack.push(p);
      }
      return seen;
    };
    const mountedAt = (target: string) => [...devs.values()].find((d) => d.mountpoints.includes(target)) ?? null;
    const isEspType = (d: BlkDev): boolean | null => {
      if (d.parttype) return d.parttype.toLowerCase() === ESP_GUID || d.parttype.toLowerCase() === '0xef';
      if (d.mountpoints.includes('/boot/efi') || d.mountpoints.includes('/efi')) return true;
      return blk.has.parttype ? false : null;
    };

    const rootDev = mountedAt('/');
    let bootAnchor: BlkDev | null = null;
    if (bootMode === 'uefi') {
      bootAnchor = mountedAt('/boot/efi') ?? mountedAt('/efi');
      if (!bootAnchor) {
        const esps = [...devs.values()].filter((d) => d.type === 'part' && isEspType(d) === true);
        if (esps.length === 1) bootAnchor = esps[0];
      }
    } else if (bootMode === 'bios') {
      bootAnchor = mountedAt('/boot') ?? rootDev;
    }
    const rootSet = rootDev ? ancestors(rootDev.kname) : null;
    const bootSet = bootAnchor ? ancestors(bootAnchor.kname) : null;
    if (!rootDev) warn('disks', null, 'command-failed', 'Root filesystem device not found; system/boot disk flags unknown');

    // Disks
    const diskDevs = [...devs.values()].filter((d) => d.type === 'disk' && !/^(zram|ram|loop|fd)\d/.test(d.kname));
    const keyOf = new Map<string, string>();
    const usedKeys = new Set<string>();
    for (const d of diskDevs) {
      let key = d.wwn ? `disk:wwn:${d.wwn}` : d.serial ? `disk:serial:${d.serial}` : null;
      if (key && usedKeys.has(key)) {
        warn('disks', `disk:path:${d.kname}`, 'not-applicable', `${d.path} reports the same identifier as another disk (multipath?); keyed by device name`);
        key = null;
      }
      if (!key) {
        key = `disk:path:${d.kname}`;
        const missingCols = !blk.has.wwn || !blk.has.serial;
        warn(
          'disks',
          key,
          missingCols ? 'command-missing' : 'not-applicable',
          missingCols
            ? `${d.path}: installed lsblk does not report WWN/serial; disk keyed by device name (not stable across reboots)`
            : `${d.path} reports no WWN or serial number; disk keyed by device name (not stable across reboots)`,
        );
      }
      usedKeys.add(key);
      keyOf.set(d.kname, key);
    }
    const diskKeysOf = (k: string) => [...ancestors(k)].filter((x) => keyOf.has(x)).map((x) => keyOf.get(x)!);

    // Volumes
    const isVolume = (d: BlkDev): boolean => {
      if (d.type === 'rom' || d.type === 'loop' || /^(zram|ram|loop)\d/.test(d.kname)) return false;
      const fsOk = !!d.fstype && !CONTAINER_FS.has(d.fstype);
      if (fsOk || (d.mountpoints.length > 0 && !CONTAINER_FS.has(d.fstype ?? ''))) return true;
      const leaf = !(children.get(d.kname)?.length);
      return leaf && (d.type === 'lvm' || d.type.startsWith('raid') || d.type === 'md' || d.type === 'crypt') && !CONTAINER_FS.has(d.fstype ?? '');
    };
    const kindOf = (d: BlkDev, depth = 0): PhysicalVolumeV1['kind'] => {
      if (d.type === 'part') return 'partition';
      if (d.type === 'lvm') return 'lvm-lv';
      if (d.type.startsWith('raid') || d.type === 'md') return 'md-raid';
      if (d.type === 'crypt' && depth < 8) {
        const p = [...d.parents].map((k) => devs.get(k)).find(Boolean);
        return p ? kindOf(p, depth + 1) : 'other';
      }
      return 'other';
    };
    const volumes: PhysicalVolumeV1[] = [];
    const volumeOfPartition = new Map<string, string[]>();
    for (const d of devs.values()) {
      if (!isVolume(d)) continue;
      const anc = ancestors(d.kname);
      const chain = [...anc].map((k) => devs.get(k)!).filter(Boolean);
      let encryption: PhysicalVolumeEncryption = 'none';
      if (chain.some((x) => x.fstype === 'crypto_LUKS')) encryption = 'luks';
      else if (chain.some((x) => x.type === 'crypt') || !blk.has.fstype) encryption = 'unknown';
      const ms = mountsByDev.get(d.kname) ?? [];
      const m = ms.find((x) => x.target === '/') ?? ms[0];
      const free = m ? (m.size !== null && m.used !== null ? m.size - m.used : m.avail) : null;
      volumes.push({
        id: d.path,
        kind: kindOf(d),
        mountPoints: d.mountpoints.filter((x) => x !== '[SWAP]'),
        driveLetter: null,
        label: d.label,
        fileSystem: d.fstype,
        sizeBytes: d.size,
        freeBytes: d.fstype === 'swap' ? null : free,
        encryption,
        bitlockerProtectionStatus: null,
        diskKeys: diskKeysOf(d.kname),
      });
      for (const k of anc) if (devs.get(k)?.type === 'part') volumeOfPartition.set(k, [...(volumeOfPartition.get(k) ?? []), d.path]);
    }

    const disks: PhysicalDiskV1[] = diskDevs.map((d) => {
      const parts = (children.get(d.kname) ?? []).map((k) => devs.get(k)!).filter((p) => p && p.type === 'part');
      let partitionStyle: PhysicalPartitionStyle;
      const pt = d.pttype?.toLowerCase();
      if (pt === 'gpt') partitionStyle = 'gpt';
      else if (pt === 'dos' || pt === 'mbr') partitionStyle = 'mbr';
      else if (pt) partitionStyle = 'unknown';
      else if (parts.length === 0 && blk.has.pttype) partitionStyle = 'raw';
      else partitionStyle = 'unknown';
      const tran = d.tran?.toLowerCase() ?? null;
      const bus =
        tran === 'sata' ? 'SATA' : tran === 'sas' ? 'SAS' : tran === 'nvme' ? 'NVMe' : tran === 'usb' ? 'USB' : tran === 'iscsi' ? 'iSCSI'
        : tran === 'fc' ? 'FibreChannel' : tran === 'spi' ? 'SCSI' : tran === 'ata' ? 'ATA' : tran === 'virtio' ? 'Virtual'
        : tran ? tran.toUpperCase()
        : /^(vd|xvd)[a-z]/.test(d.kname) ? 'Virtual'
        : /^nvme/.test(d.kname) ? 'NVMe'
        : null;
      const isRemote = tran === 'iscsi' || tran === 'fc' || tran === 'tcp' || tran === 'rdma' ? true : tran || /^(vd|xvd|nvme)/.test(d.kname) ? false : null;
      const partitions: PhysicalPartitionV1[] = parts
        .map((p) => {
          const s = sysblock.get(p.kname);
          const vols = volumeOfPartition.get(p.kname) ?? [];
          return {
            number: s?.partition ?? null,
            offsetBytes: s?.start !== null && s?.start !== undefined ? s.start * 512 : null,
            sizeBytes: p.size,
            type: p.parttype,
            isBoot: bootSet ? bootSet.has(p.kname) : null,
            isSystem: rootSet ? rootSet.has(p.kname) : null,
            isEsp: isEspType(p),
            volumeId: vols.length === 1 ? vols[0] : null,
          };
        })
        .sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
      return {
        key: keyOf.get(d.kname)!,
        number: null,
        devicePath: d.path,
        model: d.model,
        serialNumber: d.serial,
        busType: bus,
        sizeBytes: d.size,
        partitionStyle,
        isBoot: bootSet ? bootSet.has(d.kname) : null,
        isSystem: rootSet ? rootSet.has(d.kname) : null,
        isDynamic: false,
        isRemote,
        partitions,
      };
    });

    return { disks, volumes, lvm: this.mapLvm(blk, priv, privWarn), raid };
  }

  private mapLvm(
    blk: BlkInfo | null,
    priv: Map<string, SectionResult>,
    privWarn: (s: string, r: string | null, what: string, res: SectionResult | undefined) => void,
  ): PhysicalLvmV1 | null {
    const report = (id: string, kind: string): Obj[] | null => {
      const r = priv.get(id);
      if (!r || r.rc !== 0) return null;
      const j = tryJson(r.stdout);
      if (!isObj(j) || !Array.isArray(j.report)) return null;
      const out: Obj[] = [];
      for (const rep of j.report) if (isObj(rep) && Array.isArray(rep[kind])) for (const x of rep[kind] as Json[]) if (isObj(x)) out.push(x);
      return out;
    };
    const lvs = report('lvs', 'lv');
    const vgs = report('vgs', 'vg');
    const pvs = report('pvs', 'pv');
    const dmName = (vg: string, lv: string) => `/dev/mapper/${vg.replace(/-/g, '--')}-${lv.replace(/-/g, '--')}`;

    if (lvs && vgs) {
      if (!pvs) privWarn('lvm', null, 'pvs failed; physical volumes of volume groups unknown', priv.get('pvs'));
      return {
        volumeGroups: vgs.map((v) => {
          const name = str(v.vg_name) ?? '';
          return {
            name,
            sizeBytes: int(v.vg_size),
            freeBytes: int(v.vg_free),
            physicalVolumes: (pvs ?? []).filter((p) => str(p.vg_name) === name).map((p) => str(p.pv_name)!).filter(Boolean),
          };
        }),
        logicalVolumes: lvs.map((l) => {
          const vg = str(l.vg_name) ?? '';
          const name = str(l.lv_name) ?? '';
          return { volumeGroup: vg, name, sizeBytes: int(l.lv_size), devicePath: dmName(vg, name) };
        }),
      };
    }

    const failed = !lvs ? priv.get('lvs') : priv.get('vgs');
    privWarn('lvm', null, `LVM report (${!lvs ? 'lvs' : 'vgs'}) failed`, failed);
    // Fallback: active LVs are visible in lsblk (device-mapper names "vg-lv", '-' inside names doubled).
    const lvDevs = blk ? [...blk.devs.values()].filter((d) => d.type === 'lvm') : [];
    if (!lvDevs.length) return null;
    const childTypes = new Map<string, string[]>();
    for (const d of blk!.devs.values()) for (const p of d.parents) childTypes.set(p, [...(childTypes.get(p) ?? []), d.type]);
    const vgMap = new Map<string, Set<string>>();
    const logicalVolumes: PhysicalLvmV1['logicalVolumes'] = [];
    for (const d of lvDevs) {
      if ((childTypes.get(d.kname) ?? []).includes('lvm')) continue; // pool / snapshot internals
      const m = /^((?:[^-]|--)+)-((?:[^-]|--)+)$/.exec(d.name);
      if (!m) continue;
      const vg = m[1].replace(/--/g, '-');
      const lv = m[2].replace(/--/g, '-');
      logicalVolumes.push({ volumeGroup: vg, name: lv, sizeBytes: d.size, devicePath: d.path });
      const pvSet = vgMap.get(vg) ?? new Set<string>();
      const stack = [...d.parents];
      const seen = new Set<string>();
      while (stack.length) {
        const k = stack.pop()!;
        if (seen.has(k)) continue;
        seen.add(k);
        const p = blk!.devs.get(k);
        if (!p) continue;
        if (p.type === 'lvm') stack.push(...p.parents);
        else pvSet.add(p.path);
      }
      vgMap.set(vg, pvSet);
    }
    return {
      volumeGroups: [...vgMap.entries()].map(([name, pv]) => ({ name, sizeBytes: null, freeBytes: null, physicalVolumes: [...pv] })),
      logicalVolumes,
    };
  }

  private mapControllers(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): PhysicalStorageControllerV1[] {
    const typeOfClass = (c: string): string | null => {
      const x = c.toLowerCase();
      if (x.includes('non-volatile memory')) return 'NVMe';
      if (x.includes('serial attached scsi')) return 'SAS';
      if (x.includes('sata')) return 'SATA';
      if (x.includes('raid')) return 'RAID';
      if (x.includes('scsi')) return 'SCSI';
      if (x.includes('ide interface')) return 'IDE';
      return null;
    };
    const lp = sys.get('lspci');
    if (lp && lp.rc === 0) {
      const out: PhysicalStorageControllerV1[] = [];
      for (const rec of lp.stdout.split(/\n\s*\n/)) {
        const f: Record<string, string> = {};
        for (const l of rec.split('\n')) {
          const m = /^(\w+):\s*(.*)$/.exec(l.trim());
          if (m && !(m[1] in f)) f[m[1]] = m[2].trim();
        }
        const cls = f.Class ?? '';
        if (!/storage|sata|raid|scsi|ide interface|non-volatile memory/i.test(cls)) continue;
        out.push({
          name: [f.Vendor, f.Device].filter(Boolean).join(' ') || f.Slot || 'unknown',
          driver: f.Driver ?? null,
          type: typeOfClass(cls),
        });
      }
      return out;
    }
    const ps = sys.get('pcisys');
    if (ps && ps.rc === 0) {
      const codes: Record<string, string | null> = { '00': 'SCSI', '01': 'IDE', '04': 'RAID', '06': 'SATA', '07': 'SAS', '08': 'NVMe' };
      const out: PhysicalStorageControllerV1[] = [];
      for (const l of lines(ps.stdout)) {
        const [slot, cls, ven, dev, drv] = l.trim().split(/\s+/);
        if (!cls || !/^0x01/i.test(cls)) continue;
        out.push({ name: `PCI ${slot} [${(ven ?? '').replace(/^0x/, '')}:${(dev ?? '').replace(/^0x/, '')}]`, driver: str(drv), type: codes[cls.slice(4, 6)] ?? null });
      }
      warn('storage-controllers', null, gapReason(lp), 'lspci not available; controllers listed from sysfs without vendor names');
      return out;
    }
    warn('storage-controllers', null, gapReason(lp), `Storage controllers could not be read: ${firstErrorLine(lp)}`);
    return [];
  }

  // — Network —

  private mapNics(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): PhysicalNicV1[] {
    interface Raw { name: string; mac: string | null; loopback: boolean; addrs: { address: string; prefixLength: number | null; family: string; dynamic: boolean; scope: string | null }[]; vlanId: number | null; operstate: string | null }
    const raws: Raw[] = [];
    const ipR = sys.get('ip_addr');
    if (!ipR || ipR.rc !== 0) {
      warn('nics', null, gapReason(ipR), `ip addr failed; network adapters not collected: ${firstErrorLine(ipR)}`);
      return [];
    }
    const json = tryJson(ipR.stdout);
    if (Array.isArray(json)) {
      for (const x of json) {
        if (!isObj(x)) continue;
        const name = str(x.ifname);
        if (!name) continue;
        const li = isObj(x.linkinfo) ? x.linkinfo : null;
        const vlanId = li && li.info_kind === 'vlan' && isObj(li.info_data) ? int(li.info_data.id) : null;
        raws.push({
          name,
          mac: str(x.address),
          loopback: x.link_type === 'loopback',
          operstate: str(x.operstate),
          vlanId,
          addrs: (Array.isArray(x.addr_info) ? x.addr_info : []).filter(isObj).map((a) => ({
            address: str(a.local) ?? '',
            prefixLength: int(a.prefixlen),
            family: str(a.family) ?? '',
            dynamic: a.dynamic === true,
            scope: str(a.scope),
          })),
        });
      }
    } else {
      let cur: Raw | null = null;
      for (const l of ipR.stdout.split('\n')) {
        const h = /^\d+:\s+([^:@\s]+)(?:@\S+)?:\s+<([^>]*)>.*?(?:state\s+(\S+))?/.exec(l);
        if (h) {
          cur = { name: h[1], mac: null, loopback: /LOOPBACK/.test(h[2]), addrs: [], vlanId: null, operstate: /state\s+(\S+)/.exec(l)?.[1] ?? null };
          raws.push(cur);
          continue;
        }
        if (!cur) continue;
        const t = l.trim();
        const lk = /^link\/(\S+)\s+(\S+)/.exec(t);
        if (lk) {
          if (lk[1] === 'loopback') cur.loopback = true;
          cur.mac = lk[2];
        }
        const vl = /^vlan protocol \S+ id (\d+)/.exec(t);
        if (vl) cur.vlanId = Number(vl[1]);
        const a = /^(inet6?)\s+([^/\s]+)(?:\/(\d+))?.*?scope\s+(\S+)(.*)$/.exec(t);
        if (a) cur.addrs.push({ address: a[2], prefixLength: a[3] ? Number(a[3]) : null, family: a[1], dynamic: /\bdynamic\b/.test(a[5]), scope: a[4] });
      }
    }

    // sysfs: speed, operstate, carrier, driver, PCI slot
    const sysNet = new Map<string, { speed: number | null; oper: string | null; carrier: string | null; driver: string | null; slot: string | null }>();
    const ns = sys.get('netsys');
    if (ns && ns.rc === 0) {
      for (const l of lines(ns.stdout)) {
        const [n, sp, op, ca, dr, dv] = l.split('|');
        const speed = int(sp);
        sysNet.set(n, { speed: speed !== null && speed > 0 && speed < 4_000_000 ? speed : null, oper: str(op), carrier: str(ca), driver: str(dr), slot: str(dv) });
      }
    } else {
      warn('nics', null, gapReason(ns), 'Link speed/driver could not be read from /sys/class/net');
    }

    // PCI descriptions by slot
    const pciName = new Map<string, string>();
    const lp = sys.get('lspci');
    if (lp && lp.rc === 0) {
      for (const rec of lp.stdout.split(/\n\s*\n/)) {
        const f: Record<string, string> = {};
        for (const l of rec.split('\n')) {
          const m = /^(\w+):\s*(.*)$/.exec(l.trim());
          if (m && !(m[1] in f)) f[m[1]] = m[2].trim();
        }
        if (f.Slot) pciName.set(f.Slot, [f.Vendor, f.Device].filter(Boolean).join(' '));
      }
    }

    // Default gateways
    const gws = new Map<string, string[]>();
    for (const id of ['ip_route', 'ip_route6']) {
      const r = sys.get(id);
      if (!r || r.rc !== 0) {
        if (id === 'ip_route') warn('nics', null, gapReason(r), `Default routes could not be read: ${firstErrorLine(r)}`);
        continue;
      }
      const j = tryJson(r.stdout);
      const entries: { dev: string | null; gw: string | null }[] = Array.isArray(j)
        ? j.filter(isObj).map((x) => ({ dev: str(x.dev), gw: str(x.gateway) }))
        : lines(r.stdout).map((l) => ({ dev: /\bdev\s+(\S+)/.exec(l)?.[1] ?? null, gw: /\bvia\s+(\S+)/.exec(l)?.[1] ?? null }));
      for (const e of entries) if (e.dev && e.gw) gws.set(e.dev, [...new Set([...(gws.get(e.dev) ?? []), e.gw])]);
    }

    // DNS: per link from resolvectl, else the global resolv.conf servers for every configured NIC.
    const dnsByLink = new Map<string, string[]>();
    let globalDns: string[] | null = null;
    const rc = sys.get('resolvectl');
    if (rc && rc.rc === 0) {
      globalDns = [];
      for (const l of lines(rc.stdout)) {
        const g = /^Global:\s*(.*)$/.exec(l.trim());
        const k = /^Link\s+\d+\s+\(([^)]+)\):\s*(.*)$/.exec(l.trim());
        if (g) globalDns.push(...g[1].split(/\s+/).filter(Boolean));
        if (k) dnsByLink.set(k[1], k[2].split(/\s+/).filter(Boolean));
      }
    } else {
      const rcf = sys.get('resolv_conf');
      if (rcf && rcf.rc === 0) {
        const all = lines(rcf.stdout).map((l) => /^\s*nameserver\s+(\S+)/.exec(l)?.[1]).filter((x): x is string => !!x);
        globalDns = all.filter((x) => x !== '127.0.0.53');
        if (all.length && !globalDns.length) {
          warn('nics', 'dns', 'command-missing', 'resolv.conf points to the systemd-resolved stub and resolvectl is not available; DNS servers unknown');
        }
      } else {
        warn('nics', 'dns', gapReason(rcf), 'DNS configuration could not be read');
      }
    }

    return raws
      .filter((r) => !r.loopback && r.name !== 'lo')
      .map((r) => {
        const s = sysNet.get(r.name);
        const inet = r.addrs.filter((a) => a.family === 'inet');
        // Lead Architect decision (M2): IPv6 link-local (fe80::/10) is never reported.
        const ips = r.addrs.filter((a) => a.address && a.scope !== 'host' && !(a.family === 'inet6' && (a.scope === 'link' || /^fe[89ab][0-9a-f]:/i.test(a.address))));
        const oper = (s?.oper ?? r.operstate ?? '').toLowerCase();
        const connected = oper === 'up' ? true : oper === 'down' || oper === 'lowerlayerdown' || oper === 'notpresent' ? false : s?.carrier === '1' ? true : s?.carrier === '0' ? false : null;
        const mac = normaliseMac(r.mac);
        const linkDns = dnsByLink.get(r.name) ?? [];
        const dns = [...new Set([...linkDns, ...(ips.length ? globalDns ?? [] : [])])];
        return {
          name: r.name,
          description: s?.slot ? pciName.get(s.slot) || null : null,
          macAddress: mac,
          ipAddresses: ips.map((a) => ({ address: a.address, prefixLength: a.prefixLength })),
          gateways: gws.get(r.name) ?? [],
          dnsServers: dns,
          dhcpEnabled: inet.length ? inet.some((a) => a.dynamic) : null,
          speedMbps: s?.speed ?? null,
          connected,
          driver: s?.driver ?? null,
          vlanId: r.vlanId,
        };
      });
  }

  // — Services —

  private mapServices(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): PhysicalServiceV1[] {
    const r = sys.get('services');
    if (!r || r.rc !== 0) {
      warn('services', null, gapReason(r), `systemctl list-units failed; services not collected: ${firstErrorLine(r)}`);
      return [];
    }
    const startModes = new Map<string, string>();
    const uf = sys.get('unit_files');
    if (uf && uf.rc === 0) {
      for (const l of lines(uf.stdout)) {
        const [u, state] = l.trim().split(/\s+/);
        if (u && state) startModes.set(u, state.toLowerCase());
      }
    } else {
      warn('services', 'startMode', gapReason(uf), 'systemctl list-unit-files failed; start modes unknown');
    }
    const rows: { unit: string; load: string; active: string; sub: string; description: string | null }[] = [];
    const json = tryJson(r.stdout);
    if (Array.isArray(json)) {
      for (const x of json) if (isObj(x) && str(x.unit)) rows.push({ unit: str(x.unit)!, load: str(x.load) ?? '', active: str(x.active) ?? '', sub: str(x.sub) ?? '', description: str(x.description) });
    } else {
      for (const l of lines(r.stdout)) {
        const m = /^[●*\s]*(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(l);
        if (m) rows.push({ unit: m[1], load: m[2], active: m[3], sub: m[4], description: str(m[5]) });
      }
    }
    return rows
      .filter((x) => x.load !== 'not-found')
      .map((x) => {
        const active = x.active.toLowerCase();
        const sub = x.sub.toLowerCase();
        const state = active === 'failed' || sub === 'failed' ? 'failed' : sub === 'dead' ? 'stopped' : sub || active || null;
        return {
          name: x.unit.replace(/\.service$/, ''),
          displayName: x.description,
          state,
          startMode: startModes.get(x.unit) ?? (x.load === 'masked' ? 'masked' : null),
          account: null,
        };
      });
  }

  // — Hyper-V guest modules —

  private mapHvModules(
    sys: Map<string, SectionResult>,
    warn: (s: string, r: string | null, reason: PhysicalCollectionGapReason, m: string) => void,
  ): PhysicalHyperVGuestSupportV1 | null {
    const known = new Set<string>(HYPERV_GUEST_MODULES);
    const modName = (p: string) => p.trim().split('/').pop()!.replace(/\.ko(\.\w+)?$/, '');
    const loadedR = sys.get('hv_loaded');
    // grep: 0 = matches, 1 = none loaded, 2 = /proc/modules unreadable.
    if (!loadedR || (loadedR.rc !== 0 && loadedR.rc !== 1)) {
      warn('hyperv-guest', null, gapReason(loadedR), `Loaded kernel modules could not be read: ${firstErrorLine(loadedR)}`);
      return null;
    }
    const loaded = new Set(lines(loadedR.stdout).map((l) => l.split(/\s+/)[0]).filter((m) => known.has(m)));
    const av = sys.get('hv_available');
    if (!av || av.rc !== 0) {
      warn('hyperv-guest', null, gapReason(av), 'Kernel module lists could not be read');
      return null;
    }
    const ls = lines(av.stdout);
    const available = new Set<string>();
    let mode: 'dep' | 'builtin' | null = null;
    let sawDep = false;
    for (const l of ls) {
      if (l === '@DEP') { mode = 'dep'; sawDep = true; continue; }
      if (l === '@NODEP') { mode = null; continue; }
      if (l === '@BUILTIN') { mode = 'builtin'; continue; }
      if (!mode) continue;
      const n = modName(l);
      if (!known.has(n)) continue;
      available.add(n);
      if (mode === 'builtin') loaded.add(n); // built into the running kernel
    }
    if (!sawDep) {
      warn('hyperv-guest', 'modulesAvailable', 'command-failed', `modules.dep for the running kernel not found; available Hyper-V modules unknown`);
      return null;
    }
    for (const m of loaded) available.add(m);
    const order = (s: Set<string>) => HYPERV_GUEST_MODULES.filter((m) => s.has(m));
    return { modulesLoaded: order(loaded), modulesAvailable: order(available) };
  }
}
