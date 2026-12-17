// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — Hyper-V adapter (WinRM / PowerShell / CIM)
//
// Read-only discovery of a Hyper-V host (backlog M1-02, contract HyperVDiscoveryResultV1,
// IMPLEMENTATION_PLAN.md §4a). Rules:
// - Scripts use only read-only cmdlets (Get-*, Compare-*, Test-*, plus ConvertTo-Json / Select /
//   Where / ForEach / Measure / Sort / Join-Path). `assertReadOnlyScript` enforces this before
//   anything is sent, and the fake source host enforces it again in tests (ADR-009).
// - Every script carries `# pwt-script-id: <id>`, prints exactly one `ConvertTo-Json -Compress`
//   document, and its output is parsed and validated here. Malformed output → DiscoveryParseError.
// - Values that cannot be read are `null`, never defaults. Per-VM / per-disk problems become
//   `warnings` (run status 'partial'); they do not fail the run.
import { createHash } from 'crypto';
import type {
  HyperVDiscoveryResultV1, HyperVHostInventoryV1, HyperVHostCapabilities, HyperVHostStorageLocation,
  HyperVGuestCapabilityV1,
  HyperVSwitchInventoryV1, HyperVVmInventoryV1, HyperVVmDiskInventoryV1, HyperVVmNicInventoryV1,
  HyperVVmFirmwareV1, HyperVVMState, HyperVReplicationState, DiscoveryErrorType,
} from '@pwt-ms/types';
import { HyperVCredentials } from '../credentials';
import {
  DiscoveryConnectionError, DiscoveryAuthError, DiscoveryTimeoutError, DiscoveryParseError,
  DiscoveryRemoteScriptError, DiscoveryHyperVRoleMissingError, discoveryErrorTypeOf,
} from '../errors';
import type { DiscoveryResult, AdapterHealth } from '../interface';
import { WinRmClient, WinRmConnectOptions, WinRmExecutor } from '../winrm/winrm-client';
import { resolveAllowedTarget, TargetResolver } from '../target-policy';

// ─── Public types ─────────────────────────────────────────────────────────────

/** Creates the WinRM executor for one host. Injectable for tests (default: WinRmClient.fromCredentials). */
export type WinRmClientFactory = (opts: WinRmConnectOptions) => WinRmExecutor;

export interface HyperVDiscoverOptions {
  /** Per WinRM request timeout. Default: creds.timeout, else 30 s. */
  timeoutSeconds?: number;
  /** Limit for one script (all Receive polls). Default 300 s. */
  commandTimeoutSeconds?: number;
  /** Injectable DNS resolver for tests; production uses DNS lookup. */
  resolver?: TargetResolver;
  /** Development-only loopback exception, shared with the physical providers. */
  allowLoopback?: boolean;
}

/**
 * Versioned policy derived from Microsoft's supported Hyper-V guest matrix.
 * The host OS caption is the only fact used here; an unrecognised caption
 * returns null so downstream assessment remains fail-closed.
 *
 * https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/supported-windows-guest-operating-systems-for-hyper-v-on-windows
 * https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/supported-linux-and-freebsd-virtual-machines-for-hyper-v-on-windows
 */
export const HYPERV_GUEST_CAPABILITY_POLICY_VERSION = 1;

function guestCapabilitiesForHost(osCaption: string | null): HyperVGuestCapabilityV1[] | null {
  if (!osCaption) return null;
  const caption = osCaption.toLowerCase();
  const supportedHost = /windows (server )?(2012|2012 r2|2016|2019|2022|2025)\b/.test(caption)
    || /windows (10|11)\b/.test(caption);
  if (!supportedHost) return null;
  return [
    { family: 'windows' },
    { family: 'linux', distributionIds: ['rhel', 'centos', 'debian', 'sles', 'sles_sap', 'ol', 'ubuntu'] },
  ];
}

export type HyperVDiscoveryWarning = HyperVDiscoveryResultV1['warnings'][number];

export type HyperVTestConnectionResult =
  | { ok: true; hostname: string | null; hypervVersion: string | null }
  | { ok: false; errorType: DiscoveryErrorType; message: string };

/** Version of the PowerShell script set below. Bump on every script change (recorded on the run). */
export const HYPERV_SCRIPT_VERSION = 'hyperv-discovery/2026-11-18.1';

// ─── PowerShell scripts ───────────────────────────────────────────────────────
// Sent with -EncodedCommand; each must stay under the cmd.exe command-line limit (a test checks).
// Only single-quoted strings; `PwtS` turns (not `pS`: that is the `ps` alias of Get-Process) enums into their names (ConvertTo-Json would emit numbers).

const PRELUDE = `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
function PwtS($v){if($null -eq $v){$null}else{[string]$v}}
function PwtE($x){$m=[string]$x.Exception.Message;if($m.Length -gt 400){$m.Substring(0,400)}else{$m}}`;

function script(id: string, body: string): { id: string; text: string } {
  return { id, text: `# pwt-script-id: ${id}\n${PRELUDE}\n${body.trim()}\n` };
}

const CLUSTERED = `$cs0=Get-Service ClusSvc -ErrorAction SilentlyContinue;$clustered=[bool]($cs0 -and [string]$cs0.Status -eq 'Running')`;

export const HYPERV_SCRIPTS = {
  health: script('hyperv.health', `$PSVersionTable.PSVersion.ToString() | ConvertTo-Json -Compress`),

  host: script('hyperv.host', `
$r=[ordered]@{Script='hyperv.host'};$w=@()
if(-not (Get-Command Get-VMHost -ErrorAction SilentlyContinue)){$r.HyperV=@{Available=$false;Reason='Hyper-V PowerShell module (Get-VMHost) not found'};ConvertTo-Json -InputObject $r -Depth 6 -Compress;exit 0}
try{$h=Get-VMHost}catch{$d=$false;$x=$_.Exception;while($x){if(($x -is [UnauthorizedAccessException]) -or ([string]$x.NativeErrorCode -eq 'AccessDenied')){$d=$true};$x=$x.InnerException}
$r.HyperV=@{Available=$false;AccessDenied=$d;Reason=(PwtE $_)};ConvertTo-Json -InputObject $r -Depth 6 -Compress;exit 0}
$r.HyperV=@{Available=$true}
$cs=Get-CimInstance Win32_ComputerSystem;$os=Get-CimInstance Win32_OperatingSystem
$r.ComputerSystem=@{Name=$cs.Name;DNSHostName=$cs.DNSHostName;Domain=$cs.Domain;PartOfDomain=$cs.PartOfDomain;TotalPhysicalMemory=$cs.TotalPhysicalMemory}
$r.OperatingSystem=@{Caption=$os.Caption;BuildNumber=$os.BuildNumber;Version=$os.Version;FreePhysicalMemoryKB=$os.FreePhysicalMemory}
$r.Processors=@(Get-CimInstance Win32_Processor|ForEach-Object{@{Name=$_.Name;NumberOfCores=$_.NumberOfCores;NumberOfLogicalProcessors=$_.NumberOfLogicalProcessors}})
$r.NumaNodeCount=$null;try{$r.NumaNodeCount=@(Get-VMHostNumaNode).Count}catch{$w+=@{Section='numa';Message=(PwtE $_)}}
$r.VMHost=@{VirtualMachineMigrationEnabled=$h.VirtualMachineMigrationEnabled;VirtualMachineMigrationAuthenticationType=(PwtS $h.VirtualMachineMigrationAuthenticationType);MaximumVirtualMachineMigrations=$h.MaximumVirtualMachineMigrations;UseAnyNetworkForMigration=$h.UseAnyNetworkForMigration;VirtualMachinePath=$h.VirtualMachinePath;VirtualHardDiskPath=$h.VirtualHardDiskPath}
$r.MigrationNetworks=$null;try{$r.MigrationNetworks=@(Get-VMMigrationNetwork|Sort-Object Priority|ForEach-Object{PwtS $_.Subnet})}catch{$w+=@{Section='migration-networks';Message=(PwtE $_)}}
$r.SupportedVersions=$null;try{$r.SupportedVersions=@(Get-VMHostSupportedVersion|ForEach-Object{@{Version=(PwtS $_.Version);IsDefault=$_.IsDefault}})}catch{$w+=@{Section='supported-versions';Message=(PwtE $_)}}
$r.VmmsVersion=$null;try{$r.VmmsVersion=(Get-Item (Join-Path $env:SystemRoot 'System32\\vmms.exe')).VersionInfo.ProductVersion}catch{$w+=@{Section='hyperv-version';Message=(PwtE $_)}}
${CLUSTERED}
$r.ClusterName=$null;if($clustered){try{$r.ClusterName=(Get-Cluster).Name}catch{$w+=@{Section='cluster';Message=(PwtE $_)}}}
$r.Warnings=$w
ConvertTo-Json -InputObject $r -Depth 6 -Compress`),

  storage: script('hyperv.storage', `
$w=@();$h=Get-VMHost
${CLUSTERED}
$vols=@(Get-CimInstance Win32_Volume -Filter 'DriveType=3'|Where-Object{$_.Name -and $_.Name -notlike '\\\\?\\*' -and $_.FileSystem -ne 'CSVFS'}|ForEach-Object{@{Name=$_.Name;Label=$_.Label;FileSystem=$_.FileSystem;Capacity=$_.Capacity;FreeSpace=$_.FreeSpace}})
$csv=@();if($clustered){try{$csv=@(foreach($c in @(Get-ClusterSharedVolume)){foreach($i in @($c.SharedVolumeInfo)){@{Name=$c.Name;Path=$i.FriendlyVolumeName;Size=$i.Partition.Size;FreeSpace=$i.Partition.FreeSpace}}})}catch{$w+=@{Section='csv';Message=(PwtE $_)}}}
ConvertTo-Json -InputObject @{Script='hyperv.storage';VirtualMachinePath=$h.VirtualMachinePath;VirtualHardDiskPath=$h.VirtualHardDiskPath;Clustered=$clustered;Volumes=$vols;ClusterSharedVolumes=$csv;Warnings=$w} -Depth 6 -Compress`),

  switches: script('hyperv.switches', `
$s=@(Get-VMSwitch|ForEach-Object{@{Name=$_.Name;SwitchType=(PwtS $_.SwitchType);NetAdapterInterfaceDescription=$_.NetAdapterInterfaceDescription;AllowManagementOS=$_.AllowManagementOS;BandwidthReservationMode=(PwtS $_.BandwidthReservationMode)}})
ConvertTo-Json -InputObject @{Script='hyperv.switches';Switches=$s} -Depth 6 -Compress`),

  vms: script('hyperv.vms', `
$w=@()
$o=@(foreach($v in @(Get-VM)){$id=[string]$v.VMId
$p=$null;try{$p=(Get-VMProcessor -VM $v).CompatibilityForMigrationEnabled}catch{$w+=@{VMId=$id;Section='processor';Message=(PwtE $_)}}
$n=$null;try{$n=@(Get-VMSnapshot -VM $v).Count}catch{$w+=@{VMId=$id;Section='checkpoints';Message=(PwtE $_)}}
@{VMId=$id;Name=$v.Name;State=(PwtS $v.State);Generation=$v.Generation;Version=(PwtS $v.Version);ProcessorCount=$v.ProcessorCount;DynamicMemoryEnabled=$v.DynamicMemoryEnabled;MemoryAssigned=$v.MemoryAssigned;MemoryStartup=$v.MemoryStartup;MemoryDemand=$v.MemoryDemand;MemoryMinimum=$v.MemoryMinimum;MemoryMaximum=$v.MemoryMaximum;UptimeSeconds=$v.Uptime.TotalSeconds;IntegrationServicesVersion=(PwtS $v.IntegrationServicesVersion);ReplicationMode=(PwtS $v.ReplicationMode);ReplicationHealth=(PwtS $v.ReplicationHealth);IsClustered=$v.IsClustered;CompatibilityForMigrationEnabled=$p;SnapshotCount=$n}})
ConvertTo-Json -InputObject @{Script='hyperv.vms';VMs=$o;Warnings=$w} -Depth 6 -Compress`),

  firmware: script('hyperv.vm-firmware', `
$w=@()
$o=@(foreach($v in @(Get-VM)){$id=[string]$v.VMId;$f=$null;$t=$null;$b=$null
if($v.Generation -eq 2){
try{$x=Get-VMFirmware -VM $v;$f=@{SecureBoot=(PwtS $x.SecureBoot);SecureBootTemplate=$x.SecureBootTemplate;BootOrder=@($x.BootOrder|ForEach-Object{@{BootType=(PwtS $_.BootType);Name=$_.Device.Name;ControllerType=(PwtS $_.Device.ControllerType);ControllerNumber=$_.Device.ControllerNumber;ControllerLocation=$_.Device.ControllerLocation;FirmwarePath=$_.FirmwarePath}})}}catch{$w+=@{VMId=$id;Section='firmware';Message=(PwtE $_)}}
try{$t=(Get-VMSecurity -VM $v).TpmEnabled}catch{$w+=@{VMId=$id;Section='security';Message=(PwtE $_)}}
}else{
try{$b=@((Get-VMBios -VM $v).StartupOrder|ForEach-Object{PwtS $_})}catch{$w+=@{VMId=$id;Section='bios';Message=(PwtE $_)}}
}
@{VMId=$id;Generation=$v.Generation;Firmware=$f;TpmEnabled=$t;BiosStartupOrder=$b}})
ConvertTo-Json -InputObject @{Script='hyperv.vm-firmware';VMs=$o;Warnings=$w} -Depth 8 -Compress`),

  disks: script('hyperv.vm-disks', `
$o=@(foreach($v in @(Get-VM)){$id=[string]$v.VMId;$d=@();$e=$null
try{$d=@(foreach($h in @(Get-VMHardDiskDrive -VM $v)){
$r=@{ControllerType=(PwtS $h.ControllerType);ControllerNumber=$h.ControllerNumber;ControllerLocation=$h.ControllerLocation;Path=$h.Path;DiskNumber=$h.DiskNumber;Vhd=$null;PhysicalSize=$null;Error=$null}
if($null -ne $h.DiskNumber){try{$r.PhysicalSize=(Get-Disk -Number $h.DiskNumber).Size}catch{$r.Error=(PwtE $_)}}elseif($h.Path){try{$x=Get-VHD -Path $h.Path;$r.Vhd=@{VhdFormat=(PwtS $x.VhdFormat);VhdType=(PwtS $x.VhdType);Size=$x.Size;FileSize=$x.FileSize;ParentPath=$x.ParentPath}}catch{$r.Error=(PwtE $_)}}
$r})}catch{$e=(PwtE $_)}
@{VMId=$id;Disks=$d;Error=$e}})
ConvertTo-Json -InputObject @{Script='hyperv.vm-disks';VMs=$o} -Depth 8 -Compress`),

  nics: script('hyperv.vm-nics', `
$o=@(foreach($v in @(Get-VM)){$id=[string]$v.VMId;$n=@();$e=$null
try{$n=@(foreach($a in @(Get-VMNetworkAdapter -VM $v)){$vl=$null;$ve=$null
try{$y=Get-VMNetworkAdapterVlan -VMNetworkAdapter $a;$vl=@{OperationMode=(PwtS $y.OperationMode);AccessVlanId=$y.AccessVlanId;NativeVlanId=$y.NativeVlanId;PrimaryVlanId=$y.PrimaryVlanId}}catch{$ve=(PwtE $_)}
@{Name=$a.Name;SwitchName=$a.SwitchName;MacAddress=$a.MacAddress;DynamicMacAddressEnabled=$a.DynamicMacAddressEnabled;IPAddresses=@($a.IPAddresses|Where-Object{$_});Vlan=$vl;Error=$ve}})}catch{$e=(PwtE $_)}
@{VMId=$id;Adapters=$n;Error=$e}})
ConvertTo-Json -InputObject @{Script='hyperv.vm-nics';VMs=$o} -Depth 8 -Compress`),

  guest: script('hyperv.vm-guest', `
$k=@();$e=$null
try{$k=@(Get-CimInstance -Namespace 'root\\virtualization\\v2' -ClassName Msvm_KvpExchangeComponent|ForEach-Object{@{VMId=[string]$_.SystemName;Items=@($_.GuestIntrinsicExchangeItems|Where-Object{$_ -match 'OSName|OSVersion'})}})}catch{$e=(PwtE $_)}
ConvertTo-Json -InputObject @{Script='hyperv.vm-guest';Kvp=$k;Error=$e} -Depth 6 -Compress`),
} as const;

/** Scripts run by `discover()`, in this order (also the order of the raw-output hash). */
export const HYPERV_DISCOVERY_SCRIPT_ORDER = ['host', 'storage', 'switches', 'vms', 'firmware', 'disks', 'nics', 'guest'] as const;

// ─── Read-only enforcement ────────────────────────────────────────────────────

const READ_ONLY_VERBS = new Set(['get', 'compare', 'test', 'convertto', 'convertfrom', 'select', 'where', 'foreach', 'measure', 'sort', 'group', 'join']);

/** Throws when a script uses a cmdlet outside the read-only verbs (ADR-009: discovery never changes a source). */
export function assertReadOnlyScript(text: string): void {
  const code = text
    .replace(/<#[\s\S]*?#>/g, ' ')
    .replace(/(^|\s)#[^\n]*/g, '$1')
    .replace(/'(?:[^']|'')*'/g, "''");
  const bad: string[] = [];
  for (const m of code.matchAll(/(?<![\w$.:\\/-])([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)\b/g)) {
    if (!READ_ONLY_VERBS.has(m[1].toLowerCase())) bad.push(`${m[1]}-${m[2]}`);
  }
  if (/\bInvoke-|\.(Delete|Kill|Stop|Start|Shutdown|RequestStateChange|InvokeMethod)\s*\(/i.test(code)) bad.push('state-changing call');
  if (bad.length) throw new Error(`Discovery script is not read-only: ${[...new Set(bad)].join(', ')}`);
}

// ─── Small validation helpers (output of our own scripts) ─────────────────────

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

class Shape {
  constructor(private readonly scriptId: string) {}

  fail(path: string, expected: string): never {
    throw new DiscoveryParseError(`Script ${this.scriptId}: ${path} is not ${expected}`);
  }
  obj(v: unknown, path: string): Obj {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) this.fail(path, 'an object');
    return v as Obj;
  }
  arr(v: unknown, path: string, nullable = false): Json[] {
    if (v === null || v === undefined) {
      if (nullable) return [];
      this.fail(path, 'an array');
    }
    // PowerShell 5.1 may unwrap a single-element array; accept an object as [object].
    if (!Array.isArray(v)) return typeof v === 'object' ? [v as Json] : this.fail(path, 'an array');
    return v;
  }
  str(v: unknown, path: string): string {
    if (typeof v !== 'string') this.fail(path, 'a string');
    return v as string;
  }
  optStr(v: unknown, path: string): string | null {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string') this.fail(path, 'a string or null');
    return (v as string).trim() === '' ? null : (v as string);
  }
  num(v: unknown, path: string): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(path, 'a number');
    return v as number;
  }
  optNum(v: unknown, path: string): number | null {
    if (v === null || v === undefined) return null;
    return this.num(v, path);
  }
  optBool(v: unknown, path: string): boolean | null {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'boolean') this.fail(path, 'a boolean or null');
    return v as boolean;
  }
}

function gb(bytes: number | null): number | null {
  if (bytes === null) return null;
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

function trimMessage(m: string, max = 300): string {
  const s = m.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

/** Turns PowerShell stderr (plain or CLIXML) into one short, script-free line. */
export function summarizeStderr(stderr: string): string {
  let text = stderr;
  if (/#< CLIXML/.test(text)) {
    const parts = [...text.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1]);
    text = parts
      .join('')
      .replace(/_x000D_/g, '')
      .replace(/_x000A_/g, '\n')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(\+|At line:|At char:|CategoryInfo|FullyQualifiedErrorId|~)/.test(l));
  return trimMessage(lines.slice(0, 2).join(' ') || 'no error output');
}

const ROLE_MISSING_RE =
  /The term '(Get-VM\w*)' is not recognized|Hyper-V (role|module|Management Tools)[^.]*not (installed|found|available)|Invalid namespace[^.]*virtualization/i;

// ─── Raw → contract mapping ───────────────────────────────────────────────────

const STATE_MAP: Record<string, HyperVVMState> = {
  off: 'off', offcritical: 'off',
  saved: 'saved', savedcritical: 'saved', fastsaved: 'saved', fastsavedcritical: 'saved',
  paused: 'paused', pausedcritical: 'paused',
  hibernated: 'suspended',
};
const RUNNING_LIKE = /^(running|starting|stopping|saving|pausing|resuming|reset|fastsaving|forceshutdown|forcereboot|componentservicing)(critical)?$/;

const REPLICATION_MAP: Record<string, HyperVReplicationState> = {
  none: 'not-replicating', primary: 'primary', replica: 'replica', extendedreplica: 'replica', testreplica: 'test-replica',
};

function mapState(raw: string, warn: (m: string) => void): HyperVVMState {
  const k = raw.toLowerCase();
  if (STATE_MAP[k]) return STATE_MAP[k];
  if (RUNNING_LIKE.test(k)) return 'running';
  warn(`VM state '${raw}' is not recognised; reported as 'unknown'`);
  return 'unknown';
}

function formatBootEntry(e: Obj): string {
  const type = typeof e.BootType === 'string' ? e.BootType : 'Unknown';
  const name = typeof e.Name === 'string' && e.Name ? e.Name : null;
  if (type === 'Drive') {
    const where =
      typeof e.ControllerType === 'string' && typeof e.ControllerNumber === 'number' && typeof e.ControllerLocation === 'number'
        ? ` (${e.ControllerType} ${e.ControllerNumber}:${e.ControllerLocation})`
        : '';
    return `${name ?? 'Drive'}${where}`;
  }
  if (type === 'Network') return name ?? 'Network Adapter';
  if (type === 'File') return `File ${typeof e.FirmwarePath === 'string' ? e.FirmwarePath : ''}`.trim();
  return name ? `${type}: ${name}` : type;
}

function unescapeXml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Reads Name/Data from a Msvm_KvpExchangeDataItem embedded-instance XML string. */
export function parseKvpItem(xml: string): { name: string; data: string } | null {
  const prop = (n: string) =>
    new RegExp(`<PROPERTY\\b[^>]*NAME="${n}"[^>]*>\\s*<VALUE>([\\s\\S]*?)</VALUE>`, 'i').exec(xml)?.[1];
  const name = prop('Name');
  const data = prop('Data');
  if (name === undefined || data === undefined) return null;
  return { name: unescapeXml(name), data: unescapeXml(data) };
}

function normPathPrefix(p: string): string {
  return p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function smbShareRoot(p: string): string | null {
  const m = /^(\\\\[^\\]+\\[^\\]+)/.exec(p);
  return m ? m[1] : null;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

const defaultFactory: WinRmClientFactory = (opts) => WinRmClient.fromCredentials(opts);

export class HyperVAdapter {
  constructor(private readonly clientFactory: WinRmClientFactory = defaultFactory) {}

  private shouldValidateTarget(host: string, options: HyperVDiscoverOptions): boolean {
    // Unit fakes intentionally use non-resolvable names (srv01, hv-pw, ...). Production uses
    // the default WinRM factory, while injected resolvers make the policy testable without DNS.
    return !!options.resolver || this.clientFactory === defaultFactory || /^[\[\]]|\d+\.\d+\.\d+\.\d+$/.test(host);
  }

  private connectOptions(host: string, creds: HyperVCredentials, options: HyperVDiscoverOptions = {}): WinRmConnectOptions {
    const scheme = creds.winrmScheme ?? 'https';
    return {
      hostAddress: host,
      username: creds.username,
      password: creds.password,
      domain: creds.domain,
      scheme,
      useHttps: scheme === 'https',
      port: creds.winrmPort ?? (scheme === 'https' ? 5986 : 5985),
      timeoutSeconds: options.timeoutSeconds ?? creds.timeout ?? 30,
      commandTimeoutSeconds: options.commandTimeoutSeconds,
      verifyCert: creds.verifyCert ?? true,
    };
  }

  /** Converts anything thrown by a client into a typed discovery error with a safe message. */
  private typed(err: unknown, host: string, timeoutMs: number, password: string): Error {
    if (discoveryErrorTypeOf(err) !== 'unknown') return err as Error;
    let msg = err instanceof Error ? err.message : String(err);
    if (password) msg = msg.split(password).join('***');
    msg = trimMessage(msg, 500);
    if (/authentication failed|HTTP 401|HTTP 403|access denied/i.test(msg)) return new DiscoveryAuthError(msg, host, err);
    if (/timed out|ETIMEDOUT/i.test(msg)) return new DiscoveryTimeoutError(msg, host, timeoutMs);
    return new DiscoveryConnectionError(msg, host, err);
  }

  /** Runs one script and returns raw stdout. Throws typed errors (remote-script for a non-zero exit). */
  private async runScript(
    client: WinRmExecutor,
    host: string,
    creds: HyperVCredentials,
    scriptId: string,
    text: string,
    timeoutMs: number,
  ): Promise<string> {
    assertReadOnlyScript(text);
    let res: { stdout: string; stderr: string; exitCode: number };
    try {
      res = await client.executePowerShell(text);
    } catch (err) {
      throw this.typed(err, host, timeoutMs, creds.password);
    }
    if (res.exitCode !== 0) {
      const summary = summarizeStderr(res.stderr ?? '');
      if (ROLE_MISSING_RE.test(res.stderr ?? '')) {
        throw new DiscoveryHyperVRoleMissingError(`Hyper-V is not available on ${host}: ${summary}`, host);
      }
      throw new DiscoveryRemoteScriptError(`PowerShell exited ${res.exitCode}: ${summary} [script ${scriptId}]`, host, res.exitCode, scriptId);
    }
    return res.stdout ?? '';
  }

  /** Legacy single-script helper (kept for health()); creates its own client. */
  private async execPowerShell(host: string, creds: HyperVCredentials, scriptText: string): Promise<string> {
    const opts = this.connectOptions(host, creds);
    const client = this.clientFactory(opts);
    try {
      const id = /pwt-script-id:\s*(\S+)/.exec(scriptText)?.[1] ?? 'adhoc';
      return await this.runScript(client, host, creds, id, scriptText, (opts.timeoutSeconds ?? 30) * 1000);
    } finally {
      client.close?.();
    }
  }

  private parse(scriptId: string, stdout: string): Obj {
    const text = stdout.replace(/^﻿/, '').trim();
    if (!text) throw new DiscoveryParseError(`Script ${scriptId}: empty output`);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DiscoveryParseError(`Script ${scriptId}: output is not valid JSON (${text.length} bytes)`);
    }
    const o = new Shape(scriptId).obj(data, 'output');
    if (o.Script !== undefined && o.Script !== scriptId) {
      throw new DiscoveryParseError(`Script ${scriptId}: output belongs to '${String(o.Script)}'`);
    }
    return o;
  }

  async health(host: string, creds: HyperVCredentials): Promise<AdapterHealth> {
    const start = Date.now();
    try {
      await this.execPowerShell(host, creds, HYPERV_SCRIPTS.health.text);
      return { reachable: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { reachable: false, error: (err as Error).message };
    }
  }

  async validate(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<boolean>> {
    const start = Date.now();
    const h = await this.health(host, creds);
    return { success: h.reachable, data: h.reachable, error: h.error, durationMs: Date.now() - start, discoveredAt: new Date() };
  }

  /**
   * Connects, authenticates and checks the Hyper-V role (runs the read-only host script).
   * Never throws: returns the typed error instead (for POST /hosts/:id/test-connection).
   */
  async testConnection(host: string, creds: HyperVCredentials, options: HyperVDiscoverOptions = {}): Promise<HyperVTestConnectionResult> {
    if (this.shouldValidateTarget(host, options)) {
      try {
        await resolveAllowedTarget(host, { resolver: options.resolver, allowLoopback: options.allowLoopback });
      } catch (err) {
        const e = this.typed(err, host, (options.timeoutSeconds ?? 30) * 1000, creds.password);
        return { ok: false, errorType: discoveryErrorTypeOf(e), message: e.message };
      }
    }
    const opts = this.connectOptions(host, creds, options);
    const client = this.clientFactory(opts);
    try {
      const raw = await this.runScript(client, host, creds, HYPERV_SCRIPTS.host.id, HYPERV_SCRIPTS.host.text, (opts.timeoutSeconds ?? 30) * 1000);
      const inv = this.mapHost(this.parse(HYPERV_SCRIPTS.host.id, raw), host, []);
      return { ok: true, hostname: inv.hostname, hypervVersion: inv.hypervVersion };
    } catch (err) {
      const e = this.typed(err, host, (opts.timeoutSeconds ?? 30) * 1000, creds.password);
      return { ok: false, errorType: discoveryErrorTypeOf(e), message: e.message };
    } finally {
      client.close?.();
    }
  }

  /**
   * Full read-only discovery of one Hyper-V host. Returns the frozen M1 contract object.
   * Throws DiscoveryAuthError / DiscoveryTimeoutError / DiscoveryConnectionError /
   * DiscoveryHyperVRoleMissingError / DiscoveryRemoteScriptError / DiscoveryParseError
   * (each with `errorType`). Exactly one WinRM client is created per call.
   */
  async discover(host: string, creds: HyperVCredentials, options: HyperVDiscoverOptions = {}): Promise<HyperVDiscoveryResultV1> {
    if (this.shouldValidateTarget(host, options)) {
      await resolveAllowedTarget(host, { resolver: options.resolver, allowLoopback: options.allowLoopback });
    }
    const opts = this.connectOptions(host, creds, options);
    const timeoutMs = (opts.timeoutSeconds ?? 30) * 1000;
    const client = this.clientFactory(opts);
    const raw: Record<string, string> = {};
    const warnings: HyperVDiscoveryWarning[] = [];
    try {
      for (const key of HYPERV_DISCOVERY_SCRIPT_ORDER) {
        const s = HYPERV_SCRIPTS[key];
        raw[key] = await this.runScript(client, host, creds, s.id, s.text, timeoutMs);
        if (key === 'host') {
          // Fail fast (typed) before running VM scripts on a host without Hyper-V.
          this.mapHost(this.parse(s.id, raw[key]), host, warnings);
        }
      }
    } finally {
      client.close?.();
    }

    warnings.length = 0; // host warnings are collected again below, in order
    const hostInv = this.mapHost(this.parse(HYPERV_SCRIPTS.host.id, raw.host), host, warnings);
    hostInv.storage = this.mapStorage(this.parse(HYPERV_SCRIPTS.storage.id, raw.storage), hostInv.capabilities, warnings);
    const switches = this.mapSwitches(this.parse(HYPERV_SCRIPTS.switches.id, raw.switches));
    const vms = this.mapVms(
      {
        vms: this.parse(HYPERV_SCRIPTS.vms.id, raw.vms),
        firmware: this.parse(HYPERV_SCRIPTS.firmware.id, raw.firmware),
        disks: this.parse(HYPERV_SCRIPTS.disks.id, raw.disks),
        nics: this.parse(HYPERV_SCRIPTS.nics.id, raw.nics),
        guest: this.parse(HYPERV_SCRIPTS.guest.id, raw.guest),
      },
      warnings,
    );

    const hash = createHash('sha256');
    for (const key of HYPERV_DISCOVERY_SCRIPT_ORDER) hash.update(raw[key], 'utf8');

    return {
      schemaVersion: 1,
      scriptVersion: HYPERV_SCRIPT_VERSION,
      host: hostInv,
      switches,
      vms,
      warnings,
      rawOutputSha256: hash.digest('hex'),
    };
  }

  // ─── mapping ────────────────────────────────────────────────────────────────

  private mapHost(o: Obj, address: string, warnings: HyperVDiscoveryWarning[]): HyperVHostInventoryV1 {
    const v = new Shape(HYPERV_SCRIPTS.host.id);
    const hv = v.obj(o.HyperV, 'HyperV');
    if (hv.Available !== true) {
      const reason = typeof hv.Reason === 'string' ? trimMessage(hv.Reason) : 'Hyper-V is not available';
      if (hv.AccessDenied === true) {
        // Authenticated over WinRM, but not authorised for Hyper-V (CIM AccessDenied, locale-independent).
        throw new DiscoveryAuthError(
          `Access to Hyper-V on ${address} was denied: the account needs membership in 'Hyper-V Administrators' (or local Administrators). ${reason}`,
          address,
        );
      }
      throw new DiscoveryHyperVRoleMissingError(`Hyper-V role/module not available on ${address}: ${reason}`, address);
    }
    const cs = v.obj(o.ComputerSystem, 'ComputerSystem');
    const os = v.obj(o.OperatingSystem, 'OperatingSystem');
    const osCaption = v.optStr(os.Caption, 'OperatingSystem.Caption');
    const vmh = v.obj(o.VMHost, 'VMHost');
    const procs = v.arr(o.Processors, 'Processors').map((p, i) => v.obj(p, `Processors[${i}]`));

    const dnsHost = v.optStr(cs.DNSHostName, 'ComputerSystem.DNSHostName');
    const hostname = dnsHost ?? v.optStr(cs.Name, 'ComputerSystem.Name');
    if (!hostname) v.fail('ComputerSystem.DNSHostName/Name', 'a host name');
    const domain = v.optStr(cs.Domain, 'ComputerSystem.Domain');
    const partOfDomain = v.optBool(cs.PartOfDomain, 'ComputerSystem.PartOfDomain');
    const totalBytes = v.optNum(cs.TotalPhysicalMemory, 'ComputerSystem.TotalPhysicalMemory');
    const freeKb = v.optNum(os.FreePhysicalMemoryKB, 'OperatingSystem.FreePhysicalMemoryKB');

    const cores = procs.map((p, i) => v.optNum(p.NumberOfCores, `Processors[${i}].NumberOfCores`));
    const logical = procs.map((p, i) => v.optNum(p.NumberOfLogicalProcessors, `Processors[${i}].NumberOfLogicalProcessors`));

    for (const [i, w] of v.arr(o.Warnings, 'Warnings', true).entries()) {
      const wo = v.obj(w, `Warnings[${i}]`);
      warnings.push({ scope: 'host', ref: null, message: trimMessage(`${String(wo.Section ?? 'host')}: ${String(wo.Message ?? '')}`) });
    }

    const authRaw = v.optStr(vmh.VirtualMachineMigrationAuthenticationType, 'VMHost.VirtualMachineMigrationAuthenticationType');
    const authType = authRaw === 'CredSSP' || authRaw === 'Kerberos' ? authRaw : null;
    if (authRaw && !authType) warnings.push({ scope: 'host', ref: null, message: `Unknown live migration authentication type '${authRaw}'` });

    const versions = o.SupportedVersions === null ? null : v.arr(o.SupportedVersions, 'SupportedVersions', true).map((x, i) => v.obj(x, `SupportedVersions[${i}]`));
    const capabilities: HyperVHostCapabilities = {
      liveMigrationEnabled: v.optBool(vmh.VirtualMachineMigrationEnabled, 'VMHost.VirtualMachineMigrationEnabled'),
      liveMigrationAuthType: authType,
      maxSimultaneousLiveMigrations: v.optNum(vmh.MaximumVirtualMachineMigrations, 'VMHost.MaximumVirtualMachineMigrations'),
      useAnyNetworkForMigration: v.optBool(vmh.UseAnyNetworkForMigration, 'VMHost.UseAnyNetworkForMigration'),
      migrationNetworks: v.arr(o.MigrationNetworks, 'MigrationNetworks', true).map((x, i) => v.str(x, `MigrationNetworks[${i}]`)),
      supportedVmConfigVersions: [...new Set((versions ?? []).map((x, i) => v.str(x.Version, `SupportedVersions[${i}].Version`)))],
      defaultVmConfigVersion: (() => {
        const d = (versions ?? []).find((x) => x.IsDefault === true);
        return d ? v.str(d.Version, 'SupportedVersions[default].Version') : null;
      })(),
      defaultVirtualMachinePath: v.optStr(vmh.VirtualMachinePath, 'VMHost.VirtualMachinePath'),
      defaultVirtualHardDiskPath: v.optStr(vmh.VirtualHardDiskPath, 'VMHost.VirtualHardDiskPath'),
      supportedGuestOs: guestCapabilitiesForHost(osCaption),
    };

    return {
      hostname: hostname as string,
      fqdn: partOfDomain === true && dnsHost && domain ? `${dnsHost}.${domain}` : null,
      osCaption,
      osBuild: v.optStr(os.BuildNumber, 'OperatingSystem.BuildNumber'),
      cpuModel: procs.length ? v.optStr(procs[0].Name, 'Processors[0].Name')?.trim() ?? null : null,
      cpuSockets: procs.length ? procs.length : null,
      cpuCoresPerSocket: procs.length ? cores[0] : null,
      cpuLogicalProcessors: procs.length && logical.every((n) => n !== null) ? (logical as number[]).reduce((a, b) => a + b, 0) : null,
      totalRamGb: gb(totalBytes),
      freeRamGb: freeKb === null ? null : gb(freeKb * 1024),
      numaNodes: v.optNum(o.NumaNodeCount, 'NumaNodeCount'),
      hypervVersion: v.optStr(o.VmmsVersion, 'VmmsVersion'),
      clusterName: v.optStr(o.ClusterName, 'ClusterName'),
      capabilities,
      storage: [],
    };
  }

  private mapStorage(o: Obj, caps: HyperVHostCapabilities, warnings: HyperVDiscoveryWarning[]): HyperVHostStorageLocation[] {
    const v = new Shape(HYPERV_SCRIPTS.storage.id);
    const out: HyperVHostStorageLocation[] = [];
    for (const [i, x] of v.arr(o.Volumes, 'Volumes', true).entries()) {
      const vol = v.obj(x, `Volumes[${i}]`);
      const path = v.str(vol.Name, `Volumes[${i}].Name`);
      const label = v.optStr(vol.Label, `Volumes[${i}].Label`);
      out.push({
        name: label ?? path,
        path,
        type: 'Local',
        totalGb: gb(v.optNum(vol.Capacity, `Volumes[${i}].Capacity`)),
        freeGb: gb(v.optNum(vol.FreeSpace, `Volumes[${i}].FreeSpace`)),
      });
    }
    for (const [i, x] of v.arr(o.ClusterSharedVolumes, 'ClusterSharedVolumes', true).entries()) {
      const c = v.obj(x, `ClusterSharedVolumes[${i}]`);
      out.push({
        name: v.str(c.Name, `ClusterSharedVolumes[${i}].Name`),
        path: v.str(c.Path, `ClusterSharedVolumes[${i}].Path`),
        type: 'CSV',
        totalGb: gb(v.optNum(c.Size, `ClusterSharedVolumes[${i}].Size`)),
        freeGb: gb(v.optNum(c.FreeSpace, `ClusterSharedVolumes[${i}].FreeSpace`)),
      });
    }
    for (const [i, w] of v.arr(o.Warnings, 'Warnings', true).entries()) {
      const wo = v.obj(w, `Warnings[${i}]`);
      warnings.push({ scope: 'host', ref: null, message: trimMessage(`${String(wo.Section ?? 'storage')}: ${String(wo.Message ?? '')}`) });
    }

    // Default VM/VHD paths: SMB shares are listed (capacity unknown over WinRM); local/CSV must be covered.
    const defaults = [caps.defaultVirtualMachinePath, caps.defaultVirtualHardDiskPath].filter((p): p is string => !!p);
    for (const p of defaults) {
      const share = smbShareRoot(p);
      if (share) {
        if (!out.some((s) => s.type === 'SMB' && s.path.toLowerCase() === share.toLowerCase())) {
          out.push({ name: share, path: share, type: 'SMB', totalGb: null, freeGb: null });
        }
        continue;
      }
      const np = normPathPrefix(p);
      const covered = out.some((s) => {
        const sp = normPathPrefix(s.path);
        return np === sp || np.startsWith(sp + '\\') || (sp.endsWith(':') && np.startsWith(sp));
      });
      if (!covered) warnings.push({ scope: 'host', ref: null, message: `No volume found for default path '${p}'` });
    }
    return out;
  }

  private mapSwitches(o: Obj): HyperVSwitchInventoryV1[] {
    const v = new Shape(HYPERV_SCRIPTS.switches.id);
    return v.arr(o.Switches, 'Switches', true).map((x, i) => {
      const s = v.obj(x, `Switches[${i}]`);
      const type = v.str(s.SwitchType, `Switches[${i}].SwitchType`);
      if (type !== 'External' && type !== 'Internal' && type !== 'Private') v.fail(`Switches[${i}].SwitchType`, 'External/Internal/Private');
      return {
        name: v.str(s.Name, `Switches[${i}].Name`),
        switchType: type as HyperVSwitchInventoryV1['switchType'],
        netAdapterDescription: v.optStr(s.NetAdapterInterfaceDescription, `Switches[${i}].NetAdapterInterfaceDescription`),
        allowManagementOs: v.optBool(s.AllowManagementOS, `Switches[${i}].AllowManagementOS`),
        bandwidthReservationMode: v.optStr(s.BandwidthReservationMode, `Switches[${i}].BandwidthReservationMode`),
      };
    });
  }

  private mapVms(
    src: { vms: Obj; firmware: Obj; disks: Obj; nics: Obj; guest: Obj },
    warnings: HyperVDiscoveryWarning[],
  ): HyperVVmInventoryV1[] {
    const vV = new Shape(HYPERV_SCRIPTS.vms.id);
    const fV = new Shape(HYPERV_SCRIPTS.firmware.id);
    const dV = new Shape(HYPERV_SCRIPTS.disks.id);
    const nV = new Shape(HYPERV_SCRIPTS.nics.id);
    const gV = new Shape(HYPERV_SCRIPTS.guest.id);

    const byId = (list: Json[], shape: Shape, label: string): Map<string, Obj> => {
      const m = new Map<string, Obj>();
      list.forEach((x, i) => {
        const o = shape.obj(x, `${label}[${i}]`);
        m.set(shape.str(o.VMId, `${label}[${i}].VMId`).toLowerCase(), o);
      });
      return m;
    };
    const fw = byId(fV.arr(src.firmware.VMs, 'VMs', true), fV, 'VMs');
    const dk = byId(dV.arr(src.disks.VMs, 'VMs', true), dV, 'VMs');
    const nc = byId(nV.arr(src.nics.VMs, 'VMs', true), nV, 'VMs');

    // Guest OS from KVP (null when integration services are off / VM not running).
    const kvp = new Map<string, { name: string | null; version: string | null }>();
    const guestErr = gV.optStr(src.guest.Error, 'Error');
    if (guestErr) warnings.push({ scope: 'host', ref: null, message: trimMessage(`guest KVP: ${guestErr}`) });
    gV.arr(src.guest.Kvp, 'Kvp', true).forEach((x, i) => {
      const k = gV.obj(x, `Kvp[${i}]`);
      const id = gV.str(k.VMId, `Kvp[${i}].VMId`).toLowerCase();
      const e = { name: null as string | null, version: null as string | null };
      gV.arr(k.Items, `Kvp[${i}].Items`, true).forEach((it, j) => {
        const item = parseKvpItem(gV.str(it, `Kvp[${i}].Items[${j}]`));
        if (item?.name === 'OSName') e.name = item.data || null;
        if (item?.name === 'OSVersion') e.version = item.data || null;
      });
      kvp.set(id, e);
    });

    // Script-level per-VM warnings (processor / checkpoints / firmware / security / bios).
    const sectionWarnings = new Map<string, string[]>();
    for (const [shape, list] of [[vV, src.vms.Warnings], [fV, src.firmware.Warnings]] as const) {
      shape.arr(list, 'Warnings', true).forEach((w, i) => {
        const wo = shape.obj(w, `Warnings[${i}]`);
        const id = shape.str(wo.VMId, `Warnings[${i}].VMId`).toLowerCase();
        const arr = sectionWarnings.get(id) ?? [];
        arr.push(`${String(wo.Section ?? 'vm')}: ${String(wo.Message ?? '')}`);
        sectionWarnings.set(id, arr);
      });
    }

    return vV.arr(src.vms.VMs, 'VMs', true).map((x, i) => {
      const p = `VMs[${i}]`;
      const vm = vV.obj(x, p);
      const vmId = vV.str(vm.VMId, `${p}.VMId`).toLowerCase();
      const vmName = vV.str(vm.Name, `${p}.Name`);
      const warnVm = (message: string) => warnings.push({ scope: 'vm', ref: vmId, message: trimMessage(`${vmName}: ${message}`) });
      for (const m of sectionWarnings.get(vmId) ?? []) warnVm(m);

      const generation = vV.num(vm.Generation, `${p}.Generation`);
      if (generation !== 1 && generation !== 2) vV.fail(`${p}.Generation`, '1 or 2');
      const dynamic = vV.optBool(vm.DynamicMemoryEnabled, `${p}.DynamicMemoryEnabled`);

      const replRaw = vV.optStr(vm.ReplicationMode, `${p}.ReplicationMode`);
      let replicationState: HyperVReplicationState;
      if (replRaw && REPLICATION_MAP[replRaw.toLowerCase()]) replicationState = REPLICATION_MAP[replRaw.toLowerCase()];
      else {
        warnVm(`replication mode '${replRaw ?? 'null'}' is not recognised; reported as 'unknown'`);
        replicationState = 'unknown';
      }

      const snapshots = vV.optNum(vm.SnapshotCount, `${p}.SnapshotCount`);
      if (snapshots === null) warnVm('checkpoint count could not be read; reported as null');

      const uptime = vV.optNum(vm.UptimeSeconds, `${p}.UptimeSeconds`);
      const guest = kvp.get(vmId);

      return {
        vmId,
        vmName,
        state: mapState(vV.str(vm.State, `${p}.State`), warnVm),
        firmware: this.mapFirmware(generation as 1 | 2, fw.get(vmId), fV, warnVm),
        configurationVersion: vV.optStr(vm.Version, `${p}.Version`),
        cpuCount: vV.num(vm.ProcessorCount, `${p}.ProcessorCount`),
        processorCompatibilityMode: vV.optBool(vm.CompatibilityForMigrationEnabled, `${p}.CompatibilityForMigrationEnabled`),
        dynamicMemoryEnabled: dynamic,
        memoryAssignedGb: gb(vV.optNum(vm.MemoryAssigned, `${p}.MemoryAssigned`)),
        memoryStartupGb: gb(vV.optNum(vm.MemoryStartup, `${p}.MemoryStartup`)),
        memoryDemandGb: gb(vV.optNum(vm.MemoryDemand, `${p}.MemoryDemand`)),
        // Minimum/maximum only apply with dynamic memory; Hyper-V still reports placeholders otherwise.
        memoryMinimumGb: dynamic === true ? gb(vV.optNum(vm.MemoryMinimum, `${p}.MemoryMinimum`)) : null,
        memoryMaximumGb: dynamic === true ? gb(vV.optNum(vm.MemoryMaximum, `${p}.MemoryMaximum`)) : null,
        uptimeSeconds: uptime === null ? null : Math.floor(uptime),
        integrationServicesVersion: vV.optStr(vm.IntegrationServicesVersion, `${p}.IntegrationServicesVersion`),
        checkpointCount: snapshots,
        replicationState,
        replicationHealth: vV.optStr(vm.ReplicationHealth, `${p}.ReplicationHealth`),
        isClustered: vV.optBool(vm.IsClustered, `${p}.IsClustered`),
        guestOsName: guest?.name ?? null,
        guestOsVersion: guest?.version ?? null,
        disks: this.mapDisks(vmId, vmName, dk.get(vmId), dV, warnings, warnVm),
        nics: this.mapNics(nc.get(vmId), nV, warnVm),
      };
    });
  }

  private mapFirmware(generation: 1 | 2, o: Obj | undefined, v: Shape, warnVm: (m: string) => void): HyperVVmFirmwareV1 {
    const fw: HyperVVmFirmwareV1 = { generation, secureBootEnabled: null, secureBootTemplate: null, tpmEnabled: null, bootOrder: [] };
    if (!o) {
      warnVm('firmware inventory missing (VM not returned by the firmware script)');
      return fw;
    }
    if (generation === 2) {
      if (o.Firmware !== null && o.Firmware !== undefined) {
        const f = v.obj(o.Firmware, 'Firmware');
        const sb = v.optStr(f.SecureBoot, 'Firmware.SecureBoot');
        fw.secureBootEnabled = sb === 'On' ? true : sb === 'Off' ? false : null;
        fw.secureBootTemplate = v.optStr(f.SecureBootTemplate, 'Firmware.SecureBootTemplate');
        fw.bootOrder = v.arr(f.BootOrder, 'Firmware.BootOrder', true).map((e, i) => formatBootEntry(v.obj(e, `Firmware.BootOrder[${i}]`)));
      }
      fw.tpmEnabled = v.optBool(o.TpmEnabled, 'TpmEnabled');
    } else {
      fw.bootOrder = v.arr(o.BiosStartupOrder, 'BiosStartupOrder', true).map((e, i) => v.str(e, `BiosStartupOrder[${i}]`));
    }
    return fw;
  }

  private mapDisks(
    vmId: string,
    vmName: string,
    o: Obj | undefined,
    v: Shape,
    warnings: HyperVDiscoveryWarning[],
    warnVm: (m: string) => void,
  ): HyperVVmDiskInventoryV1[] {
    if (!o) {
      warnVm('disk inventory missing (VM not returned by the disk script)');
      return [];
    }
    const err = v.optStr(o.Error, 'Error');
    if (err) warnVm(`Get-VMHardDiskDrive failed: ${err}`);
    const out: HyperVVmDiskInventoryV1[] = [];
    v.arr(o.Disks, 'Disks', true).forEach((x, i) => {
      const p = `Disks[${i}]`;
      const d = v.obj(x, p);
      const ctrl = v.str(d.ControllerType, `${p}.ControllerType`);
      const num = v.num(d.ControllerNumber, `${p}.ControllerNumber`);
      const loc = v.num(d.ControllerLocation, `${p}.ControllerLocation`);
      const diskNumber = v.optNum(d.DiskNumber, `${p}.DiskNumber`);
      const isPassThrough = diskNumber !== null;
      const path = isPassThrough ? null : v.optStr(d.Path, `${p}.Path`);
      const ref = path ?? `${vmId}/${ctrl}${num}:${loc}`;
      if (ctrl !== 'IDE' && ctrl !== 'SCSI') {
        warnings.push({ scope: 'disk', ref, message: trimMessage(`${vmName}: controller type '${ctrl}' is not supported by the inventory contract; disk not listed`) });
        return;
      }
      const derr = v.optStr(d.Error, `${p}.Error`);
      if (derr) {
        const what = isPassThrough ? `Get-Disk ${diskNumber}` : `Get-VHD`;
        warnings.push({ scope: 'disk', ref, message: trimMessage(`${vmName}: ${what} failed: ${derr}`) });
      }
      const vhd = d.Vhd === null || d.Vhd === undefined ? null : v.obj(d.Vhd, `${p}.Vhd`);
      const fmt = vhd ? v.optStr(vhd.VhdFormat, `${p}.Vhd.VhdFormat`) : null;
      const typ = vhd ? v.optStr(vhd.VhdType, `${p}.Vhd.VhdType`) : null;
      out.push({
        controllerType: ctrl,
        controllerNumber: num,
        controllerLocation: loc,
        path,
        isPassThrough,
        format: fmt === 'VHD' || fmt === 'VHDX' || fmt === 'VHDSet' ? fmt : 'Unknown',
        vhdType: typ === 'Fixed' || typ === 'Dynamic' || typ === 'Differencing' ? typ : 'Unknown',
        virtualSizeGb: isPassThrough ? gb(v.optNum(d.PhysicalSize, `${p}.PhysicalSize`)) : vhd ? gb(v.optNum(vhd.Size, `${p}.Vhd.Size`)) : null,
        fileSizeGb: vhd ? gb(v.optNum(vhd.FileSize, `${p}.Vhd.FileSize`)) : null,
        parentPath: vhd ? v.optStr(vhd.ParentPath, `${p}.Vhd.ParentPath`) : null,
      });
    });
    return out;
  }

  private mapNics(o: Obj | undefined, v: Shape, warnVm: (m: string) => void): HyperVVmNicInventoryV1[] {
    if (!o) {
      warnVm('network adapter inventory missing (VM not returned by the NIC script)');
      return [];
    }
    const err = v.optStr(o.Error, 'Error');
    if (err) warnVm(`Get-VMNetworkAdapter failed: ${err}`);
    return v.arr(o.Adapters, 'Adapters', true).map((x, i) => {
      const p = `Adapters[${i}]`;
      const a = v.obj(x, p);
      const name = v.str(a.Name, `${p}.Name`);
      const verr = v.optStr(a.Error, `${p}.Error`);
      if (verr) warnVm(`Get-VMNetworkAdapterVlan failed for '${name}': ${verr}`);
      const vlan = a.Vlan === null || a.Vlan === undefined ? null : v.obj(a.Vlan, `${p}.Vlan`);
      const modeRaw = vlan ? v.optStr(vlan.OperationMode, `${p}.Vlan.OperationMode`) : null;
      const mode = modeRaw === 'Untagged' || modeRaw === 'Access' || modeRaw === 'Trunk' || modeRaw === 'Private' ? modeRaw : null;
      let vlanId: number | null = null;
      if (vlan && mode === 'Access') vlanId = v.optNum(vlan.AccessVlanId, `${p}.Vlan.AccessVlanId`);
      else if (vlan && mode === 'Trunk') vlanId = v.optNum(vlan.NativeVlanId, `${p}.Vlan.NativeVlanId`);
      else if (vlan && mode === 'Private') vlanId = v.optNum(vlan.PrimaryVlanId, `${p}.Vlan.PrimaryVlanId`);
      const mac = v.optStr(a.MacAddress, `${p}.MacAddress`);
      const dyn = v.optBool(a.DynamicMacAddressEnabled, `${p}.DynamicMacAddressEnabled`);
      return {
        name,
        switchName: v.optStr(a.SwitchName, `${p}.SwitchName`),
        macAddress: mac && !/^0+$/.test(mac) ? mac.toUpperCase() : null,
        isStaticMac: dyn === null ? null : !dyn,
        vlanMode: mode,
        vlanId,
        ipAddresses: v.arr(a.IPAddresses, `${p}.IPAddresses`, true).map((ip, j) => v.str(ip, `${p}.IPAddresses[${j}]`)),
      };
    });
  }
}
