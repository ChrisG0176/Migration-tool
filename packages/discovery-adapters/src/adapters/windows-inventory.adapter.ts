// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — Windows physical server inventory (WinRM / PowerShell / CIM)
//
// Read-only discovery of a physical (or physical-equivalent) Windows server (backlog M2-01, contract
// PhysicalDiscoveryResultV1, IMPLEMENTATION_PLAN.md §4b). Same patterns as the M1 Hyper-V adapter:
// - Transport: the M1 WinRmClient (injectable factory), every script sent with -EncodedCommand.
// - Scripts use only read-only cmdlets (Get-*, ConvertTo-Json, ForEach/Where/Select, and the read-only
//   Confirm-SecureBootUEFI). `assertWindowsInventoryReadOnly` checks every script before it is sent, and
//   the fake source host checks it again in tests (ADR-009). Nothing installs, writes, or touches services.
// - Every script carries `# pwt-script-id: <id>` and prints exactly one `ConvertTo-Json -Compress` document.
// - Every section is wrapped in try/catch inside PowerShell: one failing cmdlet becomes a warning with a
//   reason ('insufficient-privileges' | 'command-missing' | 'command-failed' | 'not-applicable') and a
//   null / empty section, never a failed run and never an invented value.
// - The target policy (`resolveAllowedTarget`) runs before any WinRM client is created.
import { createHash } from 'crypto';
import type {
  PhysicalDiscoveryResultV1, PhysicalDiscoveryWarning, PhysicalCollectionGapReason, PhysicalOsV1, PhysicalHardwareV1,
  PhysicalFirmwareV1, PhysicalBootMode, PhysicalDiskV1, PhysicalPartitionV1, PhysicalPartitionStyle, PhysicalVolumeV1,
  PhysicalVolumeEncryption, PhysicalSoftwareRaidV1, PhysicalStorageControllerV1, PhysicalNicV1, PhysicalServiceV1,
  PhysicalUtilisationV1,
} from '@pwt-ms/types';
import {
  DiscoveryAuthError, DiscoveryConnectionError, DiscoveryParseError, DiscoveryRemoteScriptError, DiscoveryTimeoutError,
  DiscoveryUnsupportedOsError, discoveryErrorTypeOf,
} from '../errors';
import { resolveAllowedTarget, TargetResolver } from '../target-policy';
import { WinRmClient, WinRmConnectOptions, WinRmExecutor } from '../winrm/winrm-client';
import { summarizeStderr, WinRmClientFactory } from './hyperv.adapter';

// ─── Public types ─────────────────────────────────────────────────────────────

export interface WindowsInventoryAdapterOptions {
  /** Registered address (hostname, FQDN or IP). Checked against the target policy before every connect. */
  address: string;
  credentials: { username: string; password: string; domain?: string };
  /** Default: 5986 for https, 5985 for http. */
  port?: number;
  /** Default 'https'. */
  winrmScheme?: 'http' | 'https';
  /** Default true. */
  verifyCert?: boolean;
  /** Per WinRM request timeout. Default 30 s. */
  timeoutSeconds?: number;
  /** Limit for one script (all Receive polls). Default: the client's default (300 s). */
  commandTimeoutSeconds?: number;
  /** Injectable WinRM client factory (tests). Default: WinRmClient.fromCredentials. */
  clientFactory?: WinRmClientFactory;
  /** Injectable DNS resolver for the target policy (tests never touch real DNS). */
  resolver?: TargetResolver;
  /** Development only (PWT_MS_INVENTORY_ALLOW_LOOPBACK=true). */
  allowLoopback?: boolean;
}

export interface WindowsInventoryTestConnectionResult {
  hostname: string | null;
  osName: string | null;
  elevated: boolean | null;
  hostKeyFingerprint: null;
}

/** Version of the PowerShell script set below. Bump on every script change (recorded on the run). */
export const WINDOWS_INVENTORY_SCRIPT_VERSION = 'windows-inventory/2026-11-19.1';

// ─── PowerShell scripts ───────────────────────────────────────────────────────
// Sent with -EncodedCommand; each must stay under the cmd.exe command-line limit (a test checks).
// Only single-quoted strings. Helper functions are Pwt-prefixed (aliases win over functions in PowerShell).
//   PwtS: enum/char → string   PwtE: short error message   PwtD: DateTime → ISO 8601 UTC
//   PwtR: error → gap reason (CommandNotFound → command-missing; access denied anywhere in the chain →
//         insufficient-privileges; otherwise command-failed)   PwtW: warning object for a section

const PRELUDE = `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
function PwtS($v){if($null -eq $v){$null}else{[string]$v}}
function PwtE($x){$m=[string]$x.Exception.Message;if($m.Length -gt 300){$m.Substring(0,300)}else{$m}}
function PwtD($d){if($null -eq $d){$null}else{$d.ToUniversalTime().ToString('o')}}
function PwtR($x){if($x.Exception -is [Management.Automation.CommandNotFoundException]){return 'command-missing'};$e=$x.Exception;while($e){if(($e -is [UnauthorizedAccessException]) -or ([string]$e.NativeErrorCode -eq 'AccessDenied') -or ($e.HResult -eq -2147024891)){return 'insufficient-privileges'};$e=$e.InnerException};'command-failed'}
function PwtW($s,$x){@{Section=$s;Reason=(PwtR $x);Message=(PwtE $x)}}`;

function script(id: string, body: string): { id: string; text: string } {
  return { id, text: `# pwt-script-id: ${id}\n${PRELUDE}\n${body.trim()}\n` };
}

const OUT = (depth = 6) => `$r.Warnings=$w\nConvertTo-Json -InputObject $r -Depth ${depth} -Compress`;

export const WINDOWS_INVENTORY_SCRIPTS = {
  // OS, identity, hardware, who we run as, utilisation sample.
  // First script: PowerShell < 3 (Windows 2008 R2 without WMF) has no ConvertTo-Json → a hand-built JSON line.
  os: script('windows.os', `
if($PSVersionTable.PSVersion.Major -lt 3){'{"Script":"windows.os","Legacy":true,"EnvOsVersion":"'+[Environment]::OSVersion.Version.ToString()+'"}';exit 0}
$r=[ordered]@{Script='windows.os'};$w=@()
$i=[Security.Principal.WindowsIdentity]::GetCurrent();$r.User=$i.Name;$r.Elevated=([Security.Principal.WindowsPrincipal]$i).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$r.EnvOsVersion=[Environment]::OSVersion.Version.ToString();$r.SampledAt=PwtD (Get-Date)
$r.Os=$null;try{$o=Get-CimInstance Win32_OperatingSystem;$r.Os=@{Caption=$o.Caption;Version=$o.Version;BuildNumber=$o.BuildNumber;ProductType=$o.ProductType;OSArchitecture=$o.OSArchitecture;LastBootUpTime=(PwtD $o.LastBootUpTime);InstallDate=(PwtD $o.InstallDate);TotalVisibleMemoryKB=$o.TotalVisibleMemorySize;FreePhysicalMemoryKB=$o.FreePhysicalMemory}}catch{$w+=PwtW 'os' $_}
$r.UBR=$null;try{$r.UBR=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').UBR}catch{$w+=PwtW 'os' $_}
$r.Cs=$null;try{$c=Get-CimInstance Win32_ComputerSystem;$r.Cs=@{Name=$c.Name;DNSHostName=$c.DNSHostName;Domain=$c.Domain;PartOfDomain=$c.PartOfDomain;Manufacturer=$c.Manufacturer;Model=$c.Model;TotalPhysicalMemory=$c.TotalPhysicalMemory}}catch{$w+=PwtW 'hardware' $_}
$r.Bios=$null;try{$b=Get-CimInstance Win32_BIOS;$r.Bios=@{Manufacturer=$b.Manufacturer;SerialNumber=$b.SerialNumber}}catch{$w+=PwtW 'hardware' $_}
$r.Product=$null;try{$q=Get-CimInstance Win32_ComputerSystemProduct;$r.Product=@{Vendor=$q.Vendor;Name=$q.Name;IdentifyingNumber=$q.IdentifyingNumber}}catch{$w+=PwtW 'hardware' $_}
$r.Cpu=$null;try{$r.Cpu=@(Get-CimInstance Win32_Processor|ForEach-Object{@{Name=$_.Name;Cores=$_.NumberOfCores;Logical=$_.NumberOfLogicalProcessors;Arch=$_.Architecture;Load=$_.LoadPercentage}})}catch{$w+=PwtW 'hardware' $_}
${OUT()}`),

  // Firmware: boot mode ($env:firmware_type), Secure Boot (Confirm-SecureBootUEFI, read-only), TPM.
  firmware: script('windows.firmware', `
$r=[ordered]@{Script='windows.firmware'};$w=@()
$r.FirmwareType=$env:firmware_type;$r.SecureBoot=$null;$r.SecureBootError=$null;$r.SecureBootUnsupported=$false
if($r.FirmwareType -ne 'Legacy'){try{$r.SecureBoot=Confirm-SecureBootUEFI}catch{$r.SecureBootError=PwtW 'firmware' $_;$r.SecureBootUnsupported=($_.Exception -is [PlatformNotSupportedException])}}
$r.Tpm=$null;try{$t=Get-Tpm;$r.Tpm=@{Present=$t.TpmPresent}}catch{$w+=PwtW 'tpm' $_}
$r.TpmSpec=$null;if(($null -eq $r.Tpm) -or $r.Tpm.Present){try{$r.TpmSpec=@(Get-CimInstance -Namespace 'root\\cimv2\\Security\\MicrosoftTpm' -ClassName Win32_Tpm|ForEach-Object{PwtS $_.SpecVersion})}catch{$w+=PwtW 'tpm' $_}}
${OUT()}`),

  // Physical disks, partitions (with access paths for the volume link), LDM (dynamic disk) markers.
  disks: script('windows.disks', `
$r=[ordered]@{Script='windows.disks'};$w=@()
$r.Disks=$null;try{$r.Disks=@(Get-Disk|ForEach-Object{@{Number=$_.Number;UniqueId=$_.UniqueId;SerialNumber=$_.SerialNumber;Model=$_.Model;FriendlyName=$_.FriendlyName;BusType=(PwtS $_.BusType);Size=$_.Size;PartitionStyle=(PwtS $_.PartitionStyle);IsBoot=$_.IsBoot;IsSystem=$_.IsSystem}})}catch{$w+=PwtW 'disks' $_}
$r.Partitions=$null;try{$r.Partitions=@(Get-Partition|ForEach-Object{@{DiskNumber=$_.DiskNumber;PartitionNumber=$_.PartitionNumber;Offset=$_.Offset;Size=$_.Size;GptType=$_.GptType;MbrType=$_.MbrType;IsBoot=$_.IsBoot;IsSystem=$_.IsSystem;AccessPaths=@($_.AccessPaths|Where-Object{$_})}})}catch{$w+=PwtW 'disks' $_}
$r.DiskPartitions=$null;try{$r.DiskPartitions=@(Get-CimInstance Win32_DiskPartition|ForEach-Object{@{DiskIndex=$_.DiskIndex;Type=$_.Type}})}catch{$w+=PwtW 'disks' $_}
$r.DriveLinks=$null;try{$r.DriveLinks=@(Get-CimInstance Win32_LogicalDiskToPartition|ForEach-Object{@{Partition=$_.Antecedent.DeviceID;Drive=$_.Dependent.DeviceID}})}catch{$w+=PwtW 'volumes' $_}
${OUT()}`),

  // Fixed volumes and BitLocker state.
  volumes: script('windows.volumes', `
$r=[ordered]@{Script='windows.volumes'};$w=@()
$r.Volumes=$null;try{$r.Volumes=@(Get-Volume|Where-Object{([string]$_.DriveType -eq 'Fixed') -or ([string]$_.DriveType -eq '3')}|ForEach-Object{@{UniqueId=$_.UniqueId;Path=$_.Path;DriveLetter=(PwtS $_.DriveLetter);Label=$_.FileSystemLabel;FileSystem=$_.FileSystem;Size=$_.Size;SizeRemaining=$_.SizeRemaining}})}catch{$w+=PwtW 'volumes' $_}
$r.BitLocker=$null;$r.BitLockerError=$null;try{$r.BitLocker=@(Get-BitLockerVolume|ForEach-Object{@{MountPoint=$_.MountPoint;VolumeStatus=(PwtS $_.VolumeStatus);ProtectionStatus=(PwtS $_.ProtectionStatus)}})}catch{$r.BitLockerError=PwtW 'volumes' $_}
${OUT()}`),

  // NICs, IP addresses, DNS servers, gateways / DHCP.
  network: script('windows.network', `
$r=[ordered]@{Script='windows.network'};$w=@()
$r.Adapters=$null;try{$r.Adapters=@(Get-NetAdapter|ForEach-Object{@{Name=$_.Name;Description=$_.InterfaceDescription;IfIndex=$_.ifIndex;Mac=$_.MacAddress;Status=(PwtS $_.Status);Speed=$_.Speed;Driver=$_.DriverFileName;VlanId=$_.VlanID}})}catch{$w+=PwtW 'nics' $_}
$r.Ips=$null;try{$r.Ips=@(Get-NetIPAddress|ForEach-Object{@{IfIndex=$_.InterfaceIndex;Address=$_.IPAddress;Prefix=$_.PrefixLength}})}catch{$w+=PwtW 'nics' $_}
$r.Dns=$null;try{$r.Dns=@(Get-DnsClientServerAddress|ForEach-Object{@{IfIndex=$_.InterfaceIndex;Servers=@($_.ServerAddresses|Where-Object{$_})}})}catch{$w+=PwtW 'nics' $_}
$r.Config=$null;try{$r.Config=@(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=TRUE'|ForEach-Object{@{IfIndex=$_.InterfaceIndex;Gateways=@($_.DefaultIPGateway|Where-Object{$_});Dhcp=$_.DHCPEnabled}})}catch{$w+=PwtW 'nics' $_}
${OUT()}`),

  // Services (Win32_Service: read only, nothing is started or stopped).
  services: script('windows.services', `
$r=[ordered]@{Script='windows.services'};$w=@()
$r.Services=$null;try{$r.Services=@(Get-CimInstance Win32_Service|ForEach-Object{@{Name=$_.Name;DisplayName=$_.DisplayName;State=$_.State;StartMode=$_.StartMode;Delayed=$_.DelayedAutoStart;Account=$_.StartName}})}catch{$w+=PwtW 'services' $_}
${OUT()}`),

  // Roles/features (server SKUs only) and storage controllers with their driver service.
  platform: script('windows.platform', `
$r=[ordered]@{Script='windows.platform'};$w=@()
$r.ProductType=$null;try{$r.ProductType=(Get-CimInstance Win32_OperatingSystem).ProductType}catch{$w+=PwtW 'features' $_}
$r.Features=$null;if($r.ProductType -ne 1){try{$r.Features=@(Get-WindowsFeature|Where-Object{$_.Installed}|ForEach-Object{$_.Name})}catch{$w+=PwtW 'features' $_}}
$r.Controllers=$null;try{$s=@{};Get-CimInstance Win32_PnPEntity -Filter 'ClassGuid=''{4d36e97b-e325-11ce-bfc1-08002be10318}'' OR ClassGuid=''{4d36e96a-e325-11ce-bfc1-08002be10318}'''|ForEach-Object{$s[[string]$_.PNPDeviceID]=$_.Service}
$r.Controllers=@(@(Get-CimInstance Win32_SCSIController|ForEach-Object{@{Kind='SCSI';Name=$_.Name;Driver=$s[[string]$_.PNPDeviceID]}})+@(Get-CimInstance Win32_IDEController|ForEach-Object{@{Kind='IDE';Name=$_.Name;Driver=$s[[string]$_.PNPDeviceID]}}))}catch{$w+=PwtW 'controllers' $_}
${OUT()}`),
} as const;

/** Scripts run by `discover()`, in this order (also the order of the raw-output hash). */
export const WINDOWS_INVENTORY_SCRIPT_ORDER = ['os', 'firmware', 'disks', 'volumes', 'network', 'services', 'platform'] as const;

// ─── Read-only enforcement ────────────────────────────────────────────────────

const READ_ONLY_VERBS = new Set(['get', 'convertto', 'convertfrom', 'select', 'where', 'foreach', 'measure', 'sort', 'group', 'test', 'compare']);
/** Read-only cmdlets outside the read-only verbs. */
const READ_ONLY_CMDLETS = new Set(['confirm-securebootuefi']);

/** Throws when a script uses a cmdlet outside the read-only allow-list (ADR-009: discovery never changes a source). */
export function assertWindowsInventoryReadOnly(text: string): void {
  const code = text
    .replace(/<#[\s\S]*?#>/g, ' ')
    .replace(/(^|\s)#[^\n]*/g, '$1')
    .replace(/'(?:[^']|'')*'/g, "''");
  const bad: string[] = [];
  for (const m of code.matchAll(/(?<![\w$.:\\/-])([A-Za-z]+)-([A-Za-z][A-Za-z0-9]*)\b/g)) {
    const verb = m[1].toLowerCase();
    if (!READ_ONLY_VERBS.has(verb) && !READ_ONLY_CMDLETS.has(`${verb}-${m[2].toLowerCase()}`)) bad.push(`${m[1]}-${m[2]}`);
  }
  if (/\bInvoke-|\biex\b|\.(Delete|Kill|Stop|Start|Shutdown|Reboot|Format|Put|RequestStateChange|InvokeMethod|Set\w*|Create\w*)\s*\(/i.test(code)) {
    bad.push('state-changing call');
  }
  if (bad.length) throw new Error(`Discovery script is not read-only: ${[...new Set(bad)].join(', ')}`);
}

// ─── Validation helpers (output of our own scripts) ───────────────────────────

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
  optObj(v: unknown, path: string): Obj | null {
    return v === null || v === undefined ? null : this.obj(v, path);
  }
  /** null/undefined → null (section not collected). PowerShell 5.1 may unwrap a single-element array. */
  optArr(v: unknown, path: string): Json[] | null {
    if (v === null || v === undefined) return null;
    if (!Array.isArray(v)) return typeof v === 'object' ? [v as Json] : this.fail(path, 'an array');
    return v;
  }
  optStr(v: unknown, path: string): string | null {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string') this.fail(path, 'a string or null');
    const s = (v as string).trim();
    return s === '' ? null : s;
  }
  str(v: unknown, path: string): string {
    const s = this.optStr(v, path);
    if (s === null) this.fail(path, 'a non-empty string');
    return s;
  }
  optNum(v: unknown, path: string): number | null {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(path, 'a number or null');
    return v as number;
  }
  optBool(v: unknown, path: string): boolean | null {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'boolean') this.fail(path, 'a boolean or null');
    return v as boolean;
  }
  strList(v: unknown, path: string): string[] {
    return (this.optArr(v, path) ?? []).map((x, i) => this.optStr(x, `${path}[${i}]`)).filter((x): x is string => x !== null);
  }
}

function trimMessage(m: string, max = 300): string {
  const s = m.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

const GAP_REASONS: readonly PhysicalCollectionGapReason[] = ['insufficient-privileges', 'command-missing', 'command-failed', 'not-applicable'];

const ESP_GUID = 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b';
const LDM_GUIDS = new Set(['5808c8aa-7e8f-42e0-85d2-e1e90434cfb3', 'af9b60a0-1431-4f62-bc68-3311714a69ad']);
const MBR_LDM = 0x42;
const MBR_ESP = 0xef;

/** MSFT_Disk.BusType numeric values (when the provider returns the raw code instead of the name). */
const BUS_TYPES = [
  'Unknown', 'SCSI', 'ATAPI', 'ATA', '1394', 'SSA', 'FibreChannel', 'USB', 'RAID', 'iSCSI', 'SAS', 'SATA', 'SD', 'MMC',
  'Virtual', 'FileBackedVirtual', 'Spaces', 'NVMe', 'SCM', 'UFS',
];

function normGuid(g: string | null): string | null {
  return g ? g.replace(/[{}]/g, '').trim().toLowerCase() : null;
}

function normBusType(raw: Json | undefined): string | null {
  if (typeof raw === 'number') return BUS_TYPES[raw] && raw !== 0 ? BUS_TYPES[raw] : null;
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, '');
  if (!s || /^unknown$/i.test(s)) return null;
  if (/^\d+$/.test(s)) return normBusType(Number(s));
  if (/^storagespaces$/i.test(s)) return 'Spaces';
  return s;
}

function normPartitionStyle(raw: string | null): PhysicalPartitionStyle {
  switch ((raw ?? '').toUpperCase()) {
    case 'GPT': case '2': return 'gpt';
    case 'MBR': case '1': return 'mbr';
    case 'RAW': case '0': return 'raw';
    default: return 'unknown';
  }
}

function normMac(raw: string | null): string | null {
  if (!raw) return null;
  const hex = raw.replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12 || /^0+$/.test(hex)) return null;
  return hex.toUpperCase().match(/../g)!.join(':');
}

/** Virtual platform from SMBIOS manufacturer/model/serial. null when no hardware identity was read. */
export function detectVirtualPlatform(
  manufacturer: string | null,
  model: string | null,
  extra: (string | null)[] = [],
): { isVirtual: boolean | null; virtualPlatform: string | null } {
  if (!manufacturer && !model) return { isVirtual: null, virtualPlatform: null };
  const m = (manufacturer ?? '').toLowerCase();
  const mo = (model ?? '').toLowerCase();
  const all = [m, mo, ...extra.map((x) => (x ?? '').toLowerCase())].join(' | ');
  const hit = (p: string | null) => ({ isVirtual: p !== null, virtualPlatform: p });
  if (m.includes('microsoft corporation') && mo.includes('virtual machine')) return hit('hyperv');
  if (/vmware/.test(all)) return hit('vmware');
  if (/virtualbox|innotek/.test(all)) return hit('virtualbox');
  if (/\bxen\b|hvm domu/.test(all)) return hit('xen');
  if (/qemu|\bkvm\b|red hat|ovirt|nutanix|openstack|standard pc \(/.test(all)) return hit('kvm');
  if (/parallels/.test(all)) return hit('parallels');
  return hit(null);
}

/** Storage controller type from its name / driver service; null when it cannot be told. */
function controllerType(kind: string | null, name: string, driver: string | null): string | null {
  const s = `${name} ${driver ?? ''}`;
  if (/nvm ?express|nvme|stornvme/i.test(s)) return 'NVMe';
  if (/\braid\b|perc|smart ?array|megaraid|megasas|percsas|hpcisss|smartpqi|arcsas|lsi_mr/i.test(s)) return 'RAID';
  if (/iscsi/i.test(s)) return 'iSCSI';
  if (/fibre|\bfc\b|ql2300|qlfc|elxfc|elxstor/i.test(s)) return 'FibreChannel';
  if (/\bsas\b|lsi_sas/i.test(s)) return 'SAS';
  if (/ahci|sata|storahci|iastor/i.test(s)) return 'SATA';
  if (/scsi|storvsc/i.test(s)) return 'SCSI';
  if (kind === 'IDE' || /\bide\b|\bata\b|pciide|intelide|atapi/i.test(s)) return 'IDE';
  return null;
}

const ARCH: Record<number, string> = { 0: 'x86', 5: 'arm', 6: 'ia64', 9: 'x64', 12: 'arm64' };

// ─── Adapter ──────────────────────────────────────────────────────────────────

const defaultFactory: WinRmClientFactory = (opts) => WinRmClient.fromCredentials(opts);

type Warn = (section: string, ref: string | null, reason: PhysicalCollectionGapReason, message: string) => void;

export class WindowsInventoryAdapter {
  constructor(private readonly options: WindowsInventoryAdapterOptions) {}

  private connectOptions(): WinRmConnectOptions {
    const o = this.options;
    const scheme = o.winrmScheme ?? 'https';
    return {
      hostAddress: o.address,
      username: o.credentials.username,
      password: o.credentials.password,
      domain: o.credentials.domain,
      scheme,
      useHttps: scheme === 'https',
      port: o.port ?? (scheme === 'https' ? 5986 : 5985),
      timeoutSeconds: o.timeoutSeconds ?? 30,
      commandTimeoutSeconds: o.commandTimeoutSeconds,
      verifyCert: o.verifyCert ?? true,
    };
  }

  private get timeoutMs(): number {
    return (this.options.timeoutSeconds ?? 30) * 1000;
  }

  /** Converts anything thrown by a client into a typed discovery error with a safe message (as M1). */
  private typed(err: unknown): Error {
    if (discoveryErrorTypeOf(err) !== 'unknown') return err as Error;
    const host = this.options.address;
    let msg = err instanceof Error ? err.message : String(err);
    const pw = this.options.credentials.password;
    if (pw) msg = msg.split(pw).join('***');
    msg = trimMessage(msg, 500);
    if (/authentication failed|HTTP 401|HTTP 403|access denied/i.test(msg)) return new DiscoveryAuthError(msg, host, err);
    if (/timed out|ETIMEDOUT/i.test(msg)) return new DiscoveryTimeoutError(msg, host, this.timeoutMs);
    return new DiscoveryConnectionError(msg, host, err);
  }

  /** Target policy first (no client is created for a refused target), then exactly one client. */
  private async connect(): Promise<WinRmExecutor> {
    await resolveAllowedTarget(this.options.address, { resolver: this.options.resolver, allowLoopback: this.options.allowLoopback });
    return (this.options.clientFactory ?? defaultFactory)(this.connectOptions());
  }

  private async runScript(client: WinRmExecutor, key: keyof typeof WINDOWS_INVENTORY_SCRIPTS): Promise<string> {
    const s = WINDOWS_INVENTORY_SCRIPTS[key];
    assertWindowsInventoryReadOnly(s.text);
    let res: { stdout: string; stderr: string; exitCode: number };
    try {
      res = await client.executePowerShell(s.text);
    } catch (err) {
      throw this.typed(err);
    }
    if (res.exitCode !== 0) {
      throw new DiscoveryRemoteScriptError(
        `PowerShell exited ${res.exitCode}: ${summarizeStderr(res.stderr ?? '')} [script ${s.id}]`,
        this.options.address,
        res.exitCode,
        s.id,
      );
    }
    return res.stdout ?? '';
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
    if (o.Script !== scriptId) throw new DiscoveryParseError(`Script ${scriptId}: output belongs to '${String(o.Script)}'`);
    return o;
  }

  /** Windows older than 6.2 (Server 2012 / Windows 8), or PowerShell < 3, cannot be inventoried. */
  private assertSupported(o: Obj): void {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.os.id);
    const os = o.Legacy === true ? null : v.optObj(o.Os, 'Os');
    const version = (os && v.optStr(os.Version, 'Os.Version')) ?? v.optStr(o.EnvOsVersion, 'EnvOsVersion');
    const m = /^(\d+)\.(\d+)/.exec(version ?? '');
    const host = this.options.address;
    if (o.Legacy === true) {
      throw new DiscoveryUnsupportedOsError(
        `Windows ${version ?? '(unknown version)'} on ${host} runs PowerShell < 3.0; inventory needs Windows Server 2012 (6.2) or later`,
        host,
      );
    }
    if (m && (Number(m[1]) < 6 || (Number(m[1]) === 6 && Number(m[2]) < 2))) {
      throw new DiscoveryUnsupportedOsError(`Windows ${version} on ${host} is older than 6.2 (Server 2012); not supported for inventory`, host);
    }
  }

  /**
   * Connects (after the target policy), authenticates and reads the OS script only.
   * Throws the same typed errors as discover() (auth / timeout / connection / unsupported-os / ...).
   */
  async testConnection(): Promise<WindowsInventoryTestConnectionResult> {
    const client = await this.connect();
    try {
      const o = this.parse(WINDOWS_INVENTORY_SCRIPTS.os.id, await this.runScript(client, 'os'));
      this.assertSupported(o);
      const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.os.id);
      const cs = v.optObj(o.Cs, 'Cs');
      const os = v.optObj(o.Os, 'Os');
      return {
        hostname: cs ? v.optStr(cs.DNSHostName, 'Cs.DNSHostName') ?? v.optStr(cs.Name, 'Cs.Name') : null,
        osName: os ? v.optStr(os.Caption, 'Os.Caption') : null,
        elevated: v.optBool(o.Elevated, 'Elevated'),
        hostKeyFingerprint: null,
      };
    } finally {
      client.close?.();
    }
  }

  /**
   * Full read-only inventory of one Windows server. Returns the frozen M2 contract object.
   * Throws DiscoveryConnectionError (incl. target policy) / DiscoveryAuthError / DiscoveryTimeoutError /
   * DiscoveryUnsupportedOsError / DiscoveryRemoteScriptError / DiscoveryParseError (each with `errorType`).
   * Missing privileges or cmdlets never throw: they become warnings and null / empty sections.
   */
  async discover(): Promise<PhysicalDiscoveryResultV1> {
    const client = await this.connect();
    const raw: Record<string, string> = {};
    try {
      for (const key of WINDOWS_INVENTORY_SCRIPT_ORDER) {
        raw[key] = await this.runScript(client, key);
        // Fail fast (typed) on an unsupported OS before running the storage/network scripts.
        if (key === 'os') this.assertSupported(this.parse(WINDOWS_INVENTORY_SCRIPTS.os.id, raw.os));
      }
    } finally {
      client.close?.();
    }

    const S = WINDOWS_INVENTORY_SCRIPTS;
    const out = {
      os: this.parse(S.os.id, raw.os),
      firmware: this.parse(S.firmware.id, raw.firmware),
      disks: this.parse(S.disks.id, raw.disks),
      volumes: this.parse(S.volumes.id, raw.volumes),
      network: this.parse(S.network.id, raw.network),
      services: this.parse(S.services.id, raw.services),
      platform: this.parse(S.platform.id, raw.platform),
    };

    const warnings: PhysicalDiscoveryWarning[] = [];
    const warn: Warn = (section, ref, reason, message) => warnings.push({ section, ref, reason, message: trimMessage(message) });
    const scriptWarnings = (o: Obj, id: string): PhysicalDiscoveryWarning[] => {
      const v = new Shape(id);
      return (v.optArr(o.Warnings, 'Warnings') ?? []).map((x, i) => {
        const w = v.obj(x, `Warnings[${i}]`);
        const reason = v.optStr(w.Reason, `Warnings[${i}].Reason`) as PhysicalCollectionGapReason | null;
        return {
          section: v.optStr(w.Section, `Warnings[${i}].Section`) ?? 'unknown',
          ref: v.optStr(w.Ref, `Warnings[${i}].Ref`),
          reason: reason && GAP_REASONS.includes(reason) ? reason : 'command-failed',
          message: trimMessage(v.optStr(w.Message, `Warnings[${i}].Message`) ?? 'no error message'),
        };
      });
    };
    const wOs = scriptWarnings(out.os, S.os.id);
    const wDisks = scriptWarnings(out.disks, S.disks.id);
    const wVolumes = scriptWarnings(out.volumes, S.volumes.id);
    warnings.push(...wOs);
    const { os, hardware, utilisation, collectedAs } = this.mapOs(out.os, warn);
    warnings.push(...scriptWarnings(out.firmware, S.firmware.id));
    const firmware = this.mapFirmware(out.firmware, warn);
    const installedFeatures = this.mapFeatures(out.platform, warn);
    warnings.push(...wDisks);
    const storage = this.mapStorage(out.disks, out.volumes, wVolumes, installedFeatures, warn);
    warnings.push(...scriptWarnings(out.network, S.network.id));
    const nics = this.mapNics(out.network);
    warnings.push(...scriptWarnings(out.services, S.services.id));
    const services = this.mapServices(out.services);
    warnings.push(...scriptWarnings(out.platform, S.platform.id));
    const storageControllers = this.mapControllers(out.platform);

    const hash = createHash('sha256');
    for (const key of WINDOWS_INVENTORY_SCRIPT_ORDER) hash.update(raw[key], 'utf8');

    return {
      schemaVersion: 1,
      scriptVersion: WINDOWS_INVENTORY_SCRIPT_VERSION,
      os,
      hardware,
      firmware,
      disks: storage.disks,
      volumes: storage.volumes,
      lvm: null,
      softwareRaid: storage.softwareRaid,
      storageControllers,
      nics,
      services,
      installedFeatures,
      hypervGuestSupport: null,
      utilisation,
      collectedAs,
      warnings,
      rawOutputSha256: hash.digest('hex'),
    };
  }

  // ─── mapping ────────────────────────────────────────────────────────────────

  private mapOs(o: Obj, warn: Warn): {
    os: PhysicalOsV1;
    hardware: PhysicalHardwareV1;
    utilisation: PhysicalUtilisationV1 | null;
    collectedAs: PhysicalDiscoveryResultV1['collectedAs'];
  } {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.os.id);
    const os = v.optObj(o.Os, 'Os');
    const cs = v.optObj(o.Cs, 'Cs');
    const bios = v.optObj(o.Bios, 'Bios');
    const prod = v.optObj(o.Product, 'Product');
    const cpuList = v.optArr(o.Cpu, 'Cpu');
    const cpus = cpuList ? cpuList.map((x, i) => v.obj(x, `Cpu[${i}]`)) : null;

    // OS
    const envVersion = v.optStr(o.EnvOsVersion, 'EnvOsVersion');
    const version = (os && v.optStr(os.Version, 'Os.Version')) ?? (envVersion ? envVersion.split('.').slice(0, 3).join('.') : null);
    const buildNumber = os ? v.optStr(os.BuildNumber, 'Os.BuildNumber') : null;
    const ubr = v.optNum(o.UBR, 'UBR');
    const dnsHost = cs ? v.optStr(cs.DNSHostName, 'Cs.DNSHostName') : null;
    const hostname = dnsHost ?? (cs ? v.optStr(cs.Name, 'Cs.Name') : null);
    const joined = cs ? v.optBool(cs.PartOfDomain, 'Cs.PartOfDomain') : null;
    const domain = joined === true ? v.optStr(cs!.Domain, 'Cs.Domain') : null;
    const osOut: PhysicalOsV1 = {
      family: 'windows',
      name: os ? v.optStr(os.Caption, 'Os.Caption') : null,
      version,
      build: buildNumber === null ? null : ubr === null ? buildNumber : `${buildNumber}.${ubr}`,
      distributionId: null,
      // The NT kernel version is the OS version on Windows.
      kernelVersion: version,
      hostname,
      fqdn: joined === true && dnsHost && domain ? `${dnsHost}.${domain}` : null,
      domain,
      domainJoined: joined,
      lastBootAt: os ? v.optStr(os.LastBootUpTime, 'Os.LastBootUpTime') : null,
      installedAt: os ? v.optStr(os.InstallDate, 'Os.InstallDate') : null,
    };

    // Hardware
    const manufacturer = (cs && v.optStr(cs.Manufacturer, 'Cs.Manufacturer')) ?? (prod && v.optStr(prod.Vendor, 'Product.Vendor')) ?? null;
    const model = (cs && v.optStr(cs.Model, 'Cs.Model')) ?? (prod && v.optStr(prod.Name, 'Product.Name')) ?? null;
    const serial = (bios && v.optStr(bios.SerialNumber, 'Bios.SerialNumber')) ?? (prod && v.optStr(prod.IdentifyingNumber, 'Product.IdentifyingNumber')) ?? null;
    const virt = detectVirtualPlatform(manufacturer, model, [bios ? v.optStr(bios.Manufacturer, 'Bios.Manufacturer') : null, serial]);
    const sum = (field: string): number | null => {
      if (!cpus || cpus.length === 0) return null;
      const vals = cpus.map((c, i) => v.optNum(c[field], `Cpu[${i}].${field}`));
      return vals.every((n) => n !== null) ? (vals as number[]).reduce((a, b) => a + b, 0) : null;
    };
    const osArch = os ? v.optStr(os.OSArchitecture, 'Os.OSArchitecture') : null;
    const archCode = cpus && cpus.length ? v.optNum(cpus[0].Arch, 'Cpu[0].Arch') : null;
    let architecture = archCode !== null && ARCH[archCode] ? ARCH[archCode] : null;
    if (architecture === 'x64' && osArch && /32-bit/i.test(osArch)) architecture = 'x86';
    if (architecture === null && osArch) architecture = /arm 64/i.test(osArch) ? 'arm64' : /64-bit/i.test(osArch) ? 'x64' : /32-bit/i.test(osArch) ? 'x86' : null;
    const hardware: PhysicalHardwareV1 = {
      manufacturer,
      model,
      serialNumber: serial,
      isVirtual: virt.isVirtual,
      virtualPlatform: virt.virtualPlatform,
      cpuModel: cpus && cpus.length ? v.optStr(cpus[0].Name, 'Cpu[0].Name')?.replace(/\s+/g, ' ') ?? null : null,
      cpuSockets: cpus && cpus.length ? cpus.length : null,
      cpuCores: sum('Cores'),
      cpuLogicalProcessors: sum('Logical'),
      memoryBytes: cs ? v.optNum(cs.TotalPhysicalMemory, 'Cs.TotalPhysicalMemory') : null,
      architecture,
    };

    // Utilisation sample (momentary: Win32_Processor.LoadPercentage + used physical memory).
    const loads = cpus ? cpus.map((c, i) => v.optNum(c.Load, `Cpu[${i}].Load`)) : [];
    const cpuLoad = loads.length && loads.every((n) => n !== null) ? Math.round((loads as number[]).reduce((a, b) => a + b, 0) / loads.length) : null;
    const totalKb = os ? v.optNum(os.TotalVisibleMemoryKB, 'Os.TotalVisibleMemoryKB') : null;
    const freeKb = os ? v.optNum(os.FreePhysicalMemoryKB, 'Os.FreePhysicalMemoryKB') : null;
    const memUsed = totalKb !== null && freeKb !== null ? (totalKb - freeKb) * 1024 : null;
    let utilisation: PhysicalUtilisationV1 | null = null;
    if (cpuLoad !== null || memUsed !== null) {
      utilisation = { sampledAt: v.optStr(o.SampledAt, 'SampledAt') ?? new Date().toISOString(), cpuLoadPercent: cpuLoad, memoryUsedBytes: memUsed };
    } else {
      warn('utilisation', null, 'command-failed', 'no CPU load or memory usage could be sampled');
    }

    return {
      os: osOut,
      hardware,
      utilisation,
      collectedAs: { user: v.optStr(o.User, 'User'), elevated: v.optBool(o.Elevated, 'Elevated') },
    };
  }

  private mapFirmware(o: Obj, warn: Warn): PhysicalFirmwareV1 {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.firmware.id);
    // $env:firmware_type first; a successful Confirm-SecureBootUEFI also proves UEFI.
    const ft = v.optStr(o.FirmwareType, 'FirmwareType');
    const sb = v.optBool(o.SecureBoot, 'SecureBoot');
    const sbUnsupported = v.optBool(o.SecureBootUnsupported, 'SecureBootUnsupported') === true;
    const sbError = v.optObj(o.SecureBootError, 'SecureBootError');
    const bootMode: PhysicalBootMode = ft === 'UEFI' ? 'uefi' : ft === 'Legacy' ? 'bios' : sb !== null ? 'uefi' : 'unknown';
    if (bootMode === 'unknown') {
      warn('firmware', null, 'command-failed', `boot mode could not be determined ($env:firmware_type is ${ft === null ? 'not set' : `'${ft}'`})`);
    }
    let secureBootEnabled: boolean | null = null;
    if (bootMode === 'bios') {
      secureBootEnabled = false;
      warn('firmware', null, 'not-applicable', 'Secure Boot does not apply to BIOS (legacy) boot; reported as false');
    } else if (sb !== null) {
      secureBootEnabled = sb;
    } else if (sbUnsupported && bootMode === 'uefi') {
      secureBootEnabled = false;
      warn('firmware', null, 'not-applicable', 'UEFI firmware does not support Secure Boot (Confirm-SecureBootUEFI: not supported on this platform); reported as false');
    } else if (sbError) {
      const reason = v.optStr(sbError.Reason, 'SecureBootError.Reason') as PhysicalCollectionGapReason | null;
      warn('firmware', null, reason && GAP_REASONS.includes(reason) ? reason : 'command-failed', `Secure Boot state could not be read: ${v.optStr(sbError.Message, 'SecureBootError.Message') ?? 'no message'}`);
    }

    const tpm = v.optObj(o.Tpm, 'Tpm');
    const spec = v.optArr(o.TpmSpec, 'TpmSpec');
    const specs = spec ? spec.map((x, i) => v.optStr(x, `TpmSpec[${i}]`)).filter((x): x is string => x !== null) : null;
    let tpmPresent = tpm ? v.optBool(tpm.Present, 'Tpm.Present') : null;
    if (tpmPresent === null && specs && specs.length > 0) tpmPresent = true; // a Win32_Tpm instance exists
    let tpmVersion: string | null = null;
    if (tpmPresent !== false && specs && specs.length > 0) tpmVersion = specs[0].split(',')[0].trim() || null;
    if (tpmPresent === true && specs && specs.length === 0) warn('tpm', null, 'command-failed', 'TPM present but Win32_Tpm returned no instance; version unknown');
    return { bootMode, secureBootEnabled, tpmPresent, tpmVersion };
  }

  private mapFeatures(o: Obj, warn: Warn): string[] | null {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.platform.id);
    const productType = v.optNum(o.ProductType, 'ProductType');
    if (productType === 1) {
      warn('features', null, 'not-applicable', 'client SKU: Windows roles/features (Get-WindowsFeature) exist only on server SKUs');
      return null;
    }
    const list = v.optArr(o.Features, 'Features');
    return list ? list.map((x, i) => v.str(x, `Features[${i}]`)) : null;
  }

  private mapStorage(
    d: Obj,
    vo: Obj,
    volumeWarnings: PhysicalDiscoveryWarning[],
    installedFeatures: string[] | null,
    warn: Warn,
  ): { disks: PhysicalDiskV1[]; volumes: PhysicalVolumeV1[]; softwareRaid: PhysicalSoftwareRaidV1[] } {
    const dv = new Shape(WINDOWS_INVENTORY_SCRIPTS.disks.id);
    const vv = new Shape(WINDOWS_INVENTORY_SCRIPTS.volumes.id);

    // Volumes first (partitions link to them).
    const rawVolumes = (vv.optArr(vo.Volumes, 'Volumes') ?? []).map((x, i) => {
      const p = `Volumes[${i}]`;
      const o = vv.obj(x, p);
      const letter = vv.optStr(o.DriveLetter, `${p}.DriveLetter`);
      return {
        uniqueId: vv.optStr(o.UniqueId, `${p}.UniqueId`) ?? vv.optStr(o.Path, `${p}.Path`),
        path: vv.optStr(o.Path, `${p}.Path`),
        letter: letter && /^[A-Za-z]$/.test(letter) ? letter.toUpperCase() : null,
        label: vv.optStr(o.Label, `${p}.Label`),
        fileSystem: vv.optStr(o.FileSystem, `${p}.FileSystem`),
        size: vv.optNum(o.Size, `${p}.Size`),
        free: vv.optNum(o.SizeRemaining, `${p}.SizeRemaining`),
      };
    }).filter((x) => {
      if (x.uniqueId === null) warn('volumes', null, 'command-failed', 'a volume without UniqueId/Path was skipped');
      return x.uniqueId !== null;
    }) as { uniqueId: string; path: string | null; letter: string | null; label: string | null; fileSystem: string | null; size: number | null; free: number | null }[];
    const volByPath = new Map<string, string>();
    const volByLetter = new Map<string, string>();
    for (const x of rawVolumes) {
      volByPath.set(x.uniqueId.toLowerCase(), x.uniqueId);
      if (x.path) volByPath.set(x.path.toLowerCase(), x.uniqueId);
      if (x.letter) volByLetter.set(x.letter, x.uniqueId);
    }

    // Disks + partitions.
    const diskList = dv.optArr(d.Disks, 'Disks');
    const partList = dv.optArr(d.Partitions, 'Partitions');
    const ldmList = dv.optArr(d.DiskPartitions, 'DiskPartitions');
    const linkList = dv.optArr(d.DriveLinks, 'DriveLinks');
    const partsByDisk = new Map<number, Obj[]>();
    (partList ?? []).forEach((x, i) => {
      const o = dv.obj(x, `Partitions[${i}]`);
      const n = dv.optNum(o.DiskNumber, `Partitions[${i}].DiskNumber`);
      if (n === null) return;
      partsByDisk.set(n, [...(partsByDisk.get(n) ?? []), o]);
    });
    const ldmDisks = new Set<number>();
    (ldmList ?? []).forEach((x, i) => {
      const o = dv.obj(x, `DiskPartitions[${i}]`);
      const n = dv.optNum(o.DiskIndex, `DiskPartitions[${i}].DiskIndex`);
      const t = dv.optStr(o.Type, `DiskPartitions[${i}].Type`);
      if (n !== null && t && /logical disk manager/i.test(t)) ldmDisks.add(n);
    });

    const usedKeys = new Set<string>();
    const volumeDisks = new Map<string, Set<string>>(); // volume id → disk keys
    const volumeMounts = new Map<string, Set<string>>();
    const volumeViaPartition = new Set<string>();
    const keyByNumber = new Map<number, string>();
    const dynamicKeys = new Set<string>();

    const disks: PhysicalDiskV1[] = (diskList ?? []).map((x, i) => {
      const p = `Disks[${i}]`;
      const o = dv.obj(x, p);
      const number = dv.optNum(o.Number, `${p}.Number`);
      const uniqueId = dv.optStr(o.UniqueId, `${p}.UniqueId`);
      const serial = dv.optStr(o.SerialNumber, `${p}.SerialNumber`);
      const style = normPartitionStyle(dv.optStr(o.PartitionStyle, `${p}.PartitionStyle`));
      const busType = normBusType(o.BusType);

      let key: string | null = null;
      for (const c of [uniqueId ? `disk:${uniqueId}` : null, serial ? `disk:serial:${serial}` : null]) {
        if (c && !usedKeys.has(c)) {
          key = c;
          break;
        }
      }
      if (key === null) {
        key = `disk:number:${number ?? i}`;
        warn('disks', key, 'not-applicable',
          uniqueId || serial
            ? `disk ${number ?? i} shares its UniqueId/serial number with another disk; key falls back to the disk number, which can change between boots`
            : `disk ${number ?? i} reports neither UniqueId nor serial number; key falls back to the disk number, which can change between boots`);
      }
      usedKeys.add(key);
      if (number !== null) keyByNumber.set(number, key);

      const rawParts = number !== null ? partsByDisk.get(number) ?? [] : [];
      const partitions: PhysicalPartitionV1[] = rawParts.map((po, j) => {
        const pp = `${p}.Partitions[${j}]`;
        const gpt = normGuid(dv.optStr(po.GptType, `${pp}.GptType`));
        const mbr = dv.optNum(po.MbrType, `${pp}.MbrType`);
        let volumeId: string | null = null;
        const paths = dv.strList(po.AccessPaths, `${pp}.AccessPaths`);
        for (const ap of paths) {
          const byPath = volByPath.get(ap.toLowerCase());
          const letter = /^([A-Za-z]):\\?$/.exec(ap)?.[1]?.toUpperCase();
          volumeId = volumeId ?? byPath ?? (letter ? volByLetter.get(letter) ?? null : null);
        }
        if (volumeId) {
          volumeViaPartition.add(volumeId);
          volumeDisks.set(volumeId, (volumeDisks.get(volumeId) ?? new Set()).add(key!));
          const mounts = volumeMounts.get(volumeId) ?? new Set<string>();
          for (const ap of paths) if (!/^\\\\\?\\Volume\{/i.test(ap)) mounts.add(ap);
          volumeMounts.set(volumeId, mounts);
        }
        const isEsp = style === 'gpt' ? (gpt === null ? null : gpt === ESP_GUID) : style === 'mbr' ? (mbr === null ? null : mbr === MBR_ESP) : null;
        return {
          number: dv.optNum(po.PartitionNumber, `${pp}.PartitionNumber`),
          offsetBytes: dv.optNum(po.Offset, `${pp}.Offset`),
          sizeBytes: dv.optNum(po.Size, `${pp}.Size`),
          type: style === 'gpt' ? (gpt ? `{${gpt}}` : null) : style === 'mbr' ? (mbr === null ? null : String(mbr)) : gpt ? `{${gpt}}` : mbr === null ? null : String(mbr),
          isBoot: dv.optBool(po.IsBoot, `${pp}.IsBoot`),
          isSystem: dv.optBool(po.IsSystem, `${pp}.IsSystem`),
          isEsp,
          volumeId,
        };
      });

      // Dynamic (LDM) disk: LDM partition type on the disk, or Win32_DiskPartition 'Logical Disk Manager'.
      let isDynamic: boolean | null = null;
      if (partList !== null || ldmList !== null) {
        isDynamic =
          (number !== null && ldmDisks.has(number)) ||
          rawParts.some((po) => LDM_GUIDS.has(normGuid(typeof po.GptType === 'string' ? po.GptType : null) ?? '') || po.MbrType === MBR_LDM);
      }
      if (isDynamic) dynamicKeys.add(key);

      return {
        key,
        number,
        devicePath: number !== null ? `\\\\.\\PHYSICALDRIVE${number}` : null,
        model: dv.optStr(o.Model, `${p}.Model`) ?? dv.optStr(o.FriendlyName, `${p}.FriendlyName`),
        serialNumber: serial,
        busType,
        sizeBytes: dv.optNum(o.Size, `${p}.Size`),
        partitionStyle: style,
        isBoot: dv.optBool(o.IsBoot, `${p}.IsBoot`),
        isSystem: dv.optBool(o.IsSystem, `${p}.IsSystem`),
        isDynamic,
        isRemote: busType === null ? null : busType === 'iSCSI' || busType === 'FibreChannel',
        partitions,
      };
    });

    // Volumes that are not on a basic partition (dynamic volumes): map via drive letter → LDM partitions.
    const driveDisks = new Map<string, Set<number>>();
    (linkList ?? []).forEach((x, i) => {
      const o = dv.obj(x, `DriveLinks[${i}]`);
      const part = dv.optStr(o.Partition, `DriveLinks[${i}].Partition`);
      const drive = dv.optStr(o.Drive, `DriveLinks[${i}].Drive`);
      const n = part ? /Disk #(\d+)/i.exec(part)?.[1] : undefined;
      const l = drive ? /^([A-Za-z]):/.exec(drive)?.[1]?.toUpperCase() : undefined;
      if (n !== undefined && l) driveDisks.set(l, (driveDisks.get(l) ?? new Set()).add(Number(n)));
    });

    // BitLocker.
    const blList = vv.optArr(vo.BitLocker, 'BitLocker');
    const blErr = vv.optObj(vo.BitLockerError, 'BitLockerError');
    const blReason = blErr ? (vv.optStr(blErr.Reason, 'BitLockerError.Reason') as PhysicalCollectionGapReason | null) : null;
    // Get-BitLockerVolume missing on a server whose feature list proves BitLocker is not installed → no BitLocker volumes.
    const bitlockerAbsent = blList === null && blReason === 'command-missing' && installedFeatures !== null && !installedFeatures.includes('BitLocker');
    const blByMount = new Map<string, { volumeStatus: string | null; protectionStatus: string | null }>();
    (blList ?? []).forEach((x, i) => {
      const o = vv.obj(x, `BitLocker[${i}]`);
      const mp = vv.optStr(o.MountPoint, `BitLocker[${i}].MountPoint`);
      if (mp) blByMount.set(mp.toLowerCase().replace(/\\$/, ''), {
        volumeStatus: vv.optStr(o.VolumeStatus, `BitLocker[${i}].VolumeStatus`),
        protectionStatus: vv.optStr(o.ProtectionStatus, `BitLocker[${i}].ProtectionStatus`),
      });
    });
    for (const w of volumeWarnings) warn(w.section, w.ref, w.reason, w.message);
    if (blErr && !bitlockerAbsent) {
      warn('volumes', null, blReason && GAP_REASONS.includes(blReason) ? blReason : 'command-failed',
        `BitLocker state could not be read (encryption reported as 'unknown'): ${vv.optStr(blErr.Message, 'BitLockerError.Message') ?? 'no message'}`);
    }

    const softwareRaid: PhysicalSoftwareRaidV1[] = [];
    const disksRead = diskList !== null;
    const volumes: PhysicalVolumeV1[] = rawVolumes.map((x) => {
      const keys = volumeDisks.get(x.uniqueId) ?? new Set<string>();
      if (!volumeViaPartition.has(x.uniqueId) && x.letter) {
        for (const n of driveDisks.get(x.letter) ?? []) {
          const k = keyByNumber.get(n);
          if (k) keys.add(k);
        }
      }
      const diskKeys = [...keys];
      const mounts = new Set(volumeMounts.get(x.uniqueId) ?? []);
      if (x.letter) mounts.add(`${x.letter}:\\`);
      const onDynamic = diskKeys.some((k) => dynamicKeys.has(k));
      const kind: PhysicalVolumeV1['kind'] = onDynamic ? 'dynamic' : volumeViaPartition.has(x.uniqueId) ? 'partition' : 'other';
      if (disksRead && diskKeys.length === 0) {
        warn('volumes', x.uniqueId, 'command-failed', `volume ${x.letter ? `${x.letter}: ` : ''}could not be mapped to a disk`);
      }
      if (kind === 'dynamic' && diskKeys.length > 1) {
        softwareRaid.push({ name: x.uniqueId, level: null, state: null, memberDevices: diskKeys });
        warn('raid', x.uniqueId, 'command-missing',
          `dynamic volume ${x.letter ? `${x.letter}: ` : ''}spans ${diskKeys.length} disks; its layout (spanned/striped/mirror/RAID-5) cannot be read without VDS/diskpart, so level is null`);
      }

      let encryption: PhysicalVolumeEncryption = 'unknown';
      let bitlockerProtectionStatus: PhysicalVolumeV1['bitlockerProtectionStatus'] = null;
      if (blList !== null) {
        const status = x.letter && blByMount.has(`${x.letter.toLowerCase()}:`)
          ? blByMount.get(`${x.letter.toLowerCase()}:`)
          : blByMount.has(x.uniqueId.toLowerCase().replace(/\\$/, ''))
            ? blByMount.get(x.uniqueId.toLowerCase().replace(/\\$/, ''))
            : undefined;
        // Not listed by Get-BitLockerVolume → not an encryptable (hence not a BitLocker) volume.
        const state = status;
        encryption = state === undefined ? 'none' : state === null ? 'unknown' : state.volumeStatus === 'FullyDecrypted' ? 'none' : 'bitlocker';
        if (state && encryption === 'bitlocker') {
          bitlockerProtectionStatus = state.protectionStatus === 'On'
            ? 'on'
            : state.protectionStatus === 'Off'
              ? 'suspended'
              : state.protectionStatus === 'Unknown' ? 'unknown' : null;
        }
      } else if (bitlockerAbsent) {
        encryption = 'none';
      }

      return {
        id: x.uniqueId,
        kind,
        mountPoints: [...mounts],
        driveLetter: x.letter,
        label: x.label,
        fileSystem: x.fileSystem,
        sizeBytes: x.size,
        freeBytes: x.free,
        encryption,
        bitlockerProtectionStatus,
        diskKeys,
      };
    });

    return { disks, volumes, softwareRaid };
  }

  private mapNics(o: Obj): PhysicalNicV1[] {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.network.id);
    const ips = new Map<number, { address: string; prefixLength: number | null }[]>();
    (v.optArr(o.Ips, 'Ips') ?? []).forEach((x, i) => {
      const a = v.obj(x, `Ips[${i}]`);
      const idx = v.optNum(a.IfIndex, `Ips[${i}].IfIndex`);
      const addr = v.optStr(a.Address, `Ips[${i}].Address`);
      if (idx === null || !addr || /^fe80:/i.test(addr)) return; // IPv6 link-local is not inventory
      ips.set(idx, [...(ips.get(idx) ?? []), { address: addr, prefixLength: v.optNum(a.Prefix, `Ips[${i}].Prefix`) }]);
    });
    const dns = new Map<number, string[]>();
    (v.optArr(o.Dns, 'Dns') ?? []).forEach((x, i) => {
      const a = v.obj(x, `Dns[${i}]`);
      const idx = v.optNum(a.IfIndex, `Dns[${i}].IfIndex`);
      if (idx === null) return;
      dns.set(idx, [...new Set([...(dns.get(idx) ?? []), ...v.strList(a.Servers, `Dns[${i}].Servers`)])]);
    });
    const cfg = new Map<number, { gateways: string[]; dhcp: boolean | null }>();
    (v.optArr(o.Config, 'Config') ?? []).forEach((x, i) => {
      const a = v.obj(x, `Config[${i}]`);
      const idx = v.optNum(a.IfIndex, `Config[${i}].IfIndex`);
      if (idx !== null) cfg.set(idx, { gateways: v.strList(a.Gateways, `Config[${i}].Gateways`), dhcp: v.optBool(a.Dhcp, `Config[${i}].Dhcp`) });
    });
    return (v.optArr(o.Adapters, 'Adapters') ?? []).map((x, i) => {
      const p = `Adapters[${i}]`;
      const a = v.obj(x, p);
      const idx = v.optNum(a.IfIndex, `${p}.IfIndex`);
      const status = v.optStr(a.Status, `${p}.Status`);
      const connected = status === 'Up' ? true : status && /^(Disconnected|Down|Not Present|Disabled)$/i.test(status) ? false : null;
      const speed = v.optNum(a.Speed, `${p}.Speed`);
      const vlanRaw = a.VlanId;
      const vlan = typeof vlanRaw === 'number' ? vlanRaw : typeof vlanRaw === 'string' && /^\d+$/.test(vlanRaw.trim()) ? Number(vlanRaw) : null;
      const c = idx !== null ? cfg.get(idx) : undefined;
      return {
        name: v.str(a.Name, `${p}.Name`),
        description: v.optStr(a.Description, `${p}.Description`),
        macAddress: normMac(v.optStr(a.Mac, `${p}.Mac`)),
        ipAddresses: idx !== null ? ips.get(idx) ?? [] : [],
        gateways: c?.gateways ?? [],
        dnsServers: idx !== null ? dns.get(idx) ?? [] : [],
        dhcpEnabled: c?.dhcp ?? null,
        // Speed is bits/s; disconnected adapters report 0 or 2^63-1 (meaningless) → null.
        speedMbps: connected === true && speed !== null && speed > 0 && speed < 1e15 ? Math.round(speed / 1e6) : null,
        connected,
        driver: v.optStr(a.Driver, `${p}.Driver`),
        vlanId: vlan !== null && vlan > 0 ? vlan : null,
      };
    });
  }

  private mapServices(o: Obj): PhysicalServiceV1[] {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.services.id);
    const modes: Record<string, string> = { auto: 'automatic', manual: 'manual', disabled: 'disabled', boot: 'boot', system: 'system' };
    return (v.optArr(o.Services, 'Services') ?? []).map((x, i) => {
      const p = `Services[${i}]`;
      const s = v.obj(x, p);
      const mode = v.optStr(s.StartMode, `${p}.StartMode`);
      let startMode = mode ? modes[mode.toLowerCase()] ?? mode.toLowerCase() : null;
      if (startMode === 'automatic' && v.optBool(s.Delayed, `${p}.Delayed`) === true) startMode = 'automatic-delayed';
      return {
        name: v.str(s.Name, `${p}.Name`),
        displayName: v.optStr(s.DisplayName, `${p}.DisplayName`),
        state: v.optStr(s.State, `${p}.State`)?.toLowerCase() ?? null,
        startMode,
        account: v.optStr(s.Account, `${p}.Account`),
      };
    });
  }

  private mapControllers(o: Obj): PhysicalStorageControllerV1[] {
    const v = new Shape(WINDOWS_INVENTORY_SCRIPTS.platform.id);
    return (v.optArr(o.Controllers, 'Controllers') ?? []).map((x, i) => {
      const p = `Controllers[${i}]`;
      const c = v.obj(x, p);
      const name = v.str(c.Name, `${p}.Name`);
      const driver = v.optStr(c.Driver, `${p}.Driver`);
      return { name, driver, type: controllerType(v.optStr(c.Kind, `${p}.Kind`), name, driver) };
    });
  }
}
