/**
 * SYNTHETIC Windows inventory fixtures (M2-01). Every value below is invented to match the shape the
 * windows-inventory scripts print (`ConvertTo-Json -Compress` of the script's ordered hashtable). They
 * are NOT recordings of real hosts: replace / complement them with sanitised lab recordings in M2-07.
 *
 * `fixtureHost()` scripts a read-only (source role) FakeWinRmHost that answers each discovery script by
 * its `# pwt-script-id`, so the fake's ADR-009 guard checks every script the adapter sends.
 */
import { createHash } from 'crypto';
import {
  WINDOWS_INVENTORY_SCRIPTS,
  WINDOWS_INVENTORY_SCRIPT_ORDER,
} from '../../../../src/adapters/windows-inventory.adapter';
import type { WinRmClientFactory } from '../../../../src/adapters/hyperv.adapter';
import type { WinRmConnectOptions } from '../../../../src/winrm/winrm-client';
import { FakeWinRmHost } from '../../../fakes';

export const SYNTHETIC = 'synthetic — not a recording; replace with sanitised lab recordings in M2-07';

type ScriptKey = (typeof WINDOWS_INVENTORY_SCRIPT_ORDER)[number];
type Out = Record<string, unknown>;

export interface WindowsFixture {
  _fixture: string;
  scenario: string;
  address: string;
  outputs: Record<ScriptKey, Out>;
}

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
export const vol = (guid: string) => `\\\\?\\Volume{${guid}}\\`;

export const GPT = {
  esp: '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}',
  msr: '{e3c9e316-0b5c-4db8-817d-f92df00215ae}',
  basic: '{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}',
  recovery: '{de94bba4-06d1-4d40-a16a-bfd50179d6ac}',
  ldmMeta: '{5808c8aa-7e8f-42e0-85d2-e1e90434cfb3}',
  ldmData: '{af9b60a0-1431-4f62-bc68-3311714a69ad}',
};

const ACCESS_DENIED = { Reason: 'insufficient-privileges', Message: 'Access denied' };

// ─── small builders (keep the fixtures readable) ─────────────────────────────

function osOut(p: {
  user?: string; elevated?: boolean; caption: string; version: string; productType?: number; ubr: number | null;
  name: string; domain: string; joined: boolean; manufacturer: string; model: string; serial: string;
  cpu: { name: string; cores: number; logical: number; load: number }[]; memBytes: number; freeKb: number;
  boot?: string; installed?: string; warnings?: Out[]; extra?: Out;
}): Out {
  return {
    Script: 'windows.os',
    User: p.user ?? 'CORP\\svc-inventory',
    Elevated: p.elevated ?? true,
    EnvOsVersion: `${p.version}.0`,
    SampledAt: '2026-11-19T09:30:00.0000000Z',
    Os: {
      Caption: `${p.caption} `,
      Version: p.version,
      BuildNumber: p.version.split('.')[2],
      ProductType: p.productType ?? 3,
      OSArchitecture: '64-bit',
      LastBootUpTime: p.boot ?? '2026-11-02T05:10:00.0000000Z',
      InstallDate: p.installed ?? '2021-04-12T08:00:00.0000000Z',
      TotalVisibleMemoryKB: Math.floor(p.memBytes / 1024),
      FreePhysicalMemoryKB: p.freeKb,
    },
    UBR: p.ubr,
    Cs: {
      Name: p.name.toUpperCase(), DNSHostName: p.name, Domain: p.domain, PartOfDomain: p.joined,
      Manufacturer: p.manufacturer, Model: p.model, TotalPhysicalMemory: p.memBytes,
    },
    Bios: { Manufacturer: p.manufacturer, SerialNumber: p.serial },
    Product: { Vendor: p.manufacturer, Name: p.model, IdentifyingNumber: p.serial },
    Cpu: p.cpu.map((c) => ({ Name: c.name, Cores: c.cores, Logical: c.logical, Arch: 9, Load: c.load })),
    Warnings: p.warnings ?? [],
    ...(p.extra ?? {}),
  };
}

function fwOut(p: {
  type: 'UEFI' | 'Legacy' | null; secureBoot?: boolean | null; sbError?: Out | null; sbUnsupported?: boolean;
  tpm: boolean | null; spec?: string[] | null; warnings?: Out[];
}): Out {
  return {
    Script: 'windows.firmware',
    FirmwareType: p.type,
    SecureBoot: p.secureBoot ?? null,
    SecureBootError: p.sbError ?? null,
    SecureBootUnsupported: p.sbUnsupported ?? false,
    Tpm: p.tpm === null ? null : { Present: p.tpm },
    TpmSpec: p.spec ?? null,
    Warnings: p.warnings ?? [],
  };
}

interface DiskSpec {
  n: number; uid: string | null; serial: string | null; model: string; bus: string | number; size: number;
  style: 'GPT' | 'MBR' | 'RAW'; boot: boolean; system: boolean;
}
const disk = (d: DiskSpec): Out => ({
  Number: d.n, UniqueId: d.uid, SerialNumber: d.serial, Model: d.model, FriendlyName: d.model, BusType: d.bus,
  Size: d.size, PartitionStyle: d.style, IsBoot: d.boot, IsSystem: d.system,
});
const part = (
  disk: number, n: number, offset: number, size: number, type: { gpt?: string; mbr?: number }, paths: string[],
  flags: { boot?: boolean; system?: boolean } = {},
): Out => ({
  DiskNumber: disk, PartitionNumber: n, Offset: offset, Size: size, GptType: type.gpt ?? null, MbrType: type.mbr ?? null,
  IsBoot: flags.boot ?? false, IsSystem: flags.system ?? false, AccessPaths: paths,
});
const volume = (guid: string, letter: string | null, label: string, fs: string, size: number, free: number): Out => ({
  UniqueId: vol(guid), Path: vol(guid), DriveLetter: letter, Label: label, FileSystem: fs, Size: size, SizeRemaining: free,
});
const bl = (mount: string, status: string, protection: string): Out => ({ MountPoint: mount, VolumeStatus: status, ProtectionStatus: protection });

const svc = (name: string, display: string, state: string, mode: string, delayed: boolean | null, account: string | null): Out => ({
  Name: name, DisplayName: display, State: state, StartMode: mode, Delayed: delayed, Account: account,
});
const STD_SERVICES = [
  svc('LanmanServer', 'Server', 'Running', 'Auto', false, 'LocalSystem'),
  svc('WinRM', 'Windows Remote Management (WS-Management)', 'Running', 'Auto', true, 'NT AUTHORITY\\NetworkService'),
  svc('Spooler', 'Print Spooler', 'Stopped', 'Disabled', false, 'LocalSystem'),
  svc('W32Time', 'Windows Time', 'Running', 'Manual', false, 'NT AUTHORITY\\LocalService'),
];

const nic = (name: string, desc: string, ifIndex: number, mac: string, status: string, speed: number | null, driver: string, vlan: number | null): Out => ({
  Name: name, Description: desc, IfIndex: ifIndex, Mac: mac, Status: status, Speed: speed, Driver: driver, VlanId: vlan,
});

function netOut(p: { adapters: Out[]; ips: [number, string, number][]; dns: [number, string[]][]; config: [number, string[], boolean][]; warnings?: Out[] }): Out {
  return {
    Script: 'windows.network',
    Adapters: p.adapters,
    Ips: p.ips.map(([i, a, pl]) => ({ IfIndex: i, Address: a, Prefix: pl })),
    Dns: p.dns.map(([i, s]) => ({ IfIndex: i, Servers: s })),
    Config: p.config.map(([i, g, d]) => ({ IfIndex: i, Gateways: g, Dhcp: d })),
    Warnings: p.warnings ?? [],
  };
}

const platOut = (productType: number | null, features: string[] | null, controllers: [string, string, string | null][], warnings: Out[] = []): Out => ({
  Script: 'windows.platform',
  ProductType: productType,
  Features: features,
  Controllers: controllers.map(([kind, name, driver]) => ({ Kind: kind, Name: name, Driver: driver })),
  Warnings: warnings,
});

const SERVER_FEATURES = ['FileAndStorage-Services', 'Storage-Services', 'NET-Framework-45-Core', 'PowerShellRoot', 'PowerShell', 'WoW64-Support'];
const XEON = (load: number) => ({ name: 'Intel(R) Xeon(R) Gold 6230 CPU @ 2.10GHz', cores: 20, logical: 40, load });

// ─── fixtures ─────────────────────────────────────────────────────────────────

export const FIXTURES: Record<string, WindowsFixture> = {
  // Windows Server 2012 R2 on BIOS / MBR, PERC RAID, BitLocker feature not installed.
  'ws2012r2-bios-mbr': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2012 R2, BIOS boot, MBR boot disk on a PERC RAID virtual disk, no TPM, BitLocker feature not installed',
    address: '10.20.0.15',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2012 R2 Standard', version: '6.3.9600', ubr: null, name: 'fs01',
        domain: 'corp.example.test', joined: true, manufacturer: 'Dell Inc.', model: 'PowerEdge R620', serial: 'SYN2012',
        cpu: [
          { name: 'Intel(R) Xeon(R) CPU E5-2650 v2 @ 2.60GHz', cores: 8, logical: 16, load: 12 },
          { name: 'Intel(R) Xeon(R) CPU E5-2650 v2 @ 2.60GHz', cores: 8, logical: 16, load: 18 },
        ],
        memBytes: 64 * GiB, freeKb: 32 * 1024 * 1024, installed: '2015-03-10T09:12:00.0000000Z',
      }),
      firmware: fwOut({ type: 'Legacy', tpm: false }),
      disks: {
        Script: 'windows.disks',
        Disks: [disk({ n: 0, uid: '6C81F660D0B7F50028B4A3C80A1E2F33', serial: '0033e21f0ac8a3b42800f5b7d060f681', model: 'PERC H710 Mini', bus: 'RAID', size: 599550590976, style: 'MBR', boot: true, system: true })],
        Partitions: [
          part(0, 1, MiB, 350 * MiB, { mbr: 7 }, [vol('a0000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, MiB + 350 * MiB, 599550590976 - 351 * MiB, { mbr: 7 }, ['C:\\', vol('a0000000-0000-0000-0000-000000000002')], { boot: true }),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'Installable File System' }, { DiskIndex: 0, Type: 'Installable File System' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #1', Drive: 'C:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('a0000000-0000-0000-0000-000000000001', null, 'System Reserved', 'NTFS', 350 * MiB, 100 * MiB),
          volume('a0000000-0000-0000-0000-000000000002', 'C', '', 'NTFS', 599550590976 - 351 * MiB, 200 * GiB),
        ],
        BitLocker: null,
        BitLockerError: { Section: 'volumes', Reason: 'command-missing', Message: "The term 'Get-BitLockerVolume' is not recognized as the name of a cmdlet, function, script file, or operable program." },
        Warnings: [],
      },
      network: netOut({
        adapters: [nic('Ethernet', 'Broadcom NetXtreme Gigabit Ethernet', 12, '14-FE-B5-0A-0B-0C', 'Up', 1e9, 'b57nd60a.sys', 0)],
        ips: [[12, '10.20.0.15', 24], [12, 'fe80::5c1:2bd:1234:abcd%12', 64]],
        dns: [[12, ['10.20.0.5', '10.20.0.6']]],
        config: [[12, ['10.20.0.1'], false]],
      }),
      services: { Script: 'windows.services', Services: [svc('LanmanServer', 'Server', 'Running', 'Auto', null, 'LocalSystem'), svc('Spooler', 'Print Spooler', 'Stopped', 'Disabled', null, 'LocalSystem')], Warnings: [] },
      platform: platOut(3, ['FileAndStorage-Services', 'File-Services', 'FS-FileServer', 'Storage-Services', 'PowerShellRoot', 'PowerShell'], [
        ['SCSI', 'PERC H710 Mini', 'megasas'],
        ['IDE', 'Standard Dual Channel PCI IDE Controller', 'pciide'],
      ]),
    },
  },

  // Windows Server 2016, UEFI without Secure Boot, TPM 1.2, HPE Smart Array, two NICs (one disconnected).
  'ws2016-uefi-tpm12': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2016, UEFI (Secure Boot off), TPM 1.2, GPT on HPE Smart Array, BitLocker cmdlets present but no encrypted volume',
    address: 'app16.corp.example.test',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2016 Datacenter', version: '10.0.14393', ubr: 7428, name: 'app16', domain: 'corp.example.test',
        joined: true, manufacturer: 'HPE', model: 'ProLiant DL380 Gen9', serial: 'SYN2016',
        cpu: [{ name: 'Intel(R) Xeon(R) CPU E5-2667 v4 @ 3.20GHz', cores: 8, logical: 16, load: 40 }], memBytes: 128 * GiB, freeKb: 96 * 1024 * 1024,
      }),
      firmware: fwOut({ type: 'UEFI', secureBoot: false, tpm: true, spec: ['1.2, 2, 3'] }),
      disks: {
        Script: 'windows.disks',
        Disks: [disk({ n: 0, uid: '600508B1001C5A1F2E3D4C5B6A798811', serial: 'PDNLH0BRH8V1ZK', model: 'LOGICAL VOLUME', bus: 'RAID', size: 900 * GiB, style: 'GPT', boot: true, system: true })],
        Partitions: [
          part(0, 1, MiB, 450 * MiB, { gpt: GPT.recovery }, [vol('b0000000-0000-0000-0000-000000000001')]),
          part(0, 2, 451 * MiB, 99 * MiB, { gpt: GPT.esp }, [vol('b0000000-0000-0000-0000-000000000002')], { system: true }),
          part(0, 3, 550 * MiB, 16 * MiB, { gpt: GPT.msr }, []),
          part(0, 4, 566 * MiB, 900 * GiB - 567 * MiB, { gpt: GPT.basic }, ['C:\\', vol('b0000000-0000-0000-0000-000000000003')], { boot: true }),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: Unknown' }, { DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #2', Drive: 'C:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('b0000000-0000-0000-0000-000000000001', null, 'Recovery', 'NTFS', 450 * MiB, 120 * MiB),
          volume('b0000000-0000-0000-0000-000000000002', null, '', 'FAT32', 99 * MiB, 70 * MiB),
          volume('b0000000-0000-0000-0000-000000000003', 'C', 'OS', 'NTFS', 900 * GiB - 567 * MiB, 610 * GiB),
        ],
        BitLocker: [bl('C:', 'FullyDecrypted', 'Off'), bl(vol('b0000000-0000-0000-0000-000000000001'), 'FullyDecrypted', 'Off')],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [
          nic('Embedded LOM 1 Port 1', 'HPE Ethernet 1Gb 4-port 331i Adapter', 4, 'C4-34-6B-11-22-33', 'Up', 1e9, 'b57nd60a.sys', 0),
          nic('Embedded LOM 1 Port 2', 'HPE Ethernet 1Gb 4-port 331i Adapter #2', 5, 'C4-34-6B-11-22-34', 'Disconnected', 0, 'b57nd60a.sys', 0),
        ],
        ips: [[4, '10.30.1.20', 23]],
        dns: [[4, ['10.30.0.10']], [5, []]],
        config: [[4, ['10.30.0.1'], false]],
      }),
      services: { Script: 'windows.services', Services: STD_SERVICES, Warnings: [] },
      platform: platOut(3, [...SERVER_FEATURES, 'Web-Server'], [['SCSI', 'Smart Array P440ar Controller', 'HpSAMD']]),
    },
  },

  // Windows Server 2019: UEFI + Secure Boot, TPM 2.0, BitLocker on the data volume D:. Fully collected (no warnings).
  'ws2019-uefi-sb-tpm2-bitlocker': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2019, UEFI + Secure Boot, TPM 2.0, NVMe boot disk, SATA data disk with BitLocker on D:, domain joined',
    address: '10.40.0.21',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2019 Standard', version: '10.0.17763', ubr: 5458, name: 'sql19', domain: 'corp.example.test',
        joined: true, manufacturer: 'Dell Inc.', model: 'PowerEdge R740', serial: 'SYN2019',
        cpu: [XEON(30), XEON(10)], memBytes: 256 * GiB, freeKb: 64 * 1024 * 1024,
      }),
      firmware: fwOut({ type: 'UEFI', secureBoot: true, tpm: true, spec: ['2.0, 0, 1.38'] }),
      disks: {
        Script: 'windows.disks',
        Disks: [
          disk({ n: 0, uid: 'eui.36344730526021450025384500000001', serial: 'S4K3NA0M600214', model: 'Dell Express Flash PM1725b 1.6TB AIC', bus: 'NVMe', size: 1600321314816, style: 'GPT', boot: true, system: true }),
          disk({ n: 1, uid: '5000C500A1B2C3D4', serial: 'ZC1A2B3C', model: 'ST4000NM0035-1V4107', bus: 'SATA', size: 4000787030016, style: 'GPT', boot: false, system: false }),
        ],
        Partitions: [
          part(0, 1, MiB, 100 * MiB, { gpt: GPT.esp }, [vol('c0000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, 101 * MiB, 16 * MiB, { gpt: GPT.msr }, []),
          part(0, 3, 117 * MiB, 1600321314816 - 1141 * MiB, { gpt: GPT.basic }, ['C:\\', vol('c0000000-0000-0000-0000-000000000002')], { boot: true }),
          part(0, 4, 1600321314816 - 1024 * MiB, 1023 * MiB, { gpt: GPT.recovery }, [vol('c0000000-0000-0000-0000-000000000003')]),
          part(1, 1, 17 * MiB, 4000787030016 - 18 * MiB, { gpt: GPT.basic }, ['D:\\', 'C:\\Mounts\\Data\\', vol('c0000000-0000-0000-0000-000000000004')]),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }, { DiskIndex: 1, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #1', Drive: 'C:' }, { Partition: 'Disk #1, Partition #0', Drive: 'D:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('c0000000-0000-0000-0000-000000000001', null, '', 'FAT32', 100 * MiB, 68 * MiB),
          volume('c0000000-0000-0000-0000-000000000002', 'C', 'OS', 'NTFS', 1600321314816 - 1141 * MiB, 1200 * GiB),
          volume('c0000000-0000-0000-0000-000000000003', null, 'Recovery', 'NTFS', 1023 * MiB, 500 * MiB),
          volume('c0000000-0000-0000-0000-000000000004', 'D', 'SQLData', 'ReFS', 4000787030016 - 18 * MiB, 2500 * GiB),
        ],
        BitLocker: [
          bl('C:', 'FullyDecrypted', 'Off'),
          bl('D:', 'FullyEncrypted', 'On'),
          bl(vol('c0000000-0000-0000-0000-000000000003'), 'FullyDecrypted', 'Off'),
        ],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [
          nic('SLOT 1 Port 1', 'Intel(R) Ethernet Converged Network Adapter X710', 7, '3C-FD-FE-AA-BB-01', 'Up', 1e10, 'i40ea68.sys', 0),
          nic('NIC2', 'Broadcom NetXtreme Gigabit Ethernet', 9, '3C-FD-FE-AA-BB-02', 'Disconnected', 9223372036854775807, 'b57nd60a.sys', null),
        ],
        ips: [[7, '10.40.0.21', 24], [7, '2001:db8:40::21', 64]],
        dns: [[7, ['10.40.0.10', '10.40.0.11']], [7, ['2001:db8:40::10']]],
        config: [[7, ['10.40.0.1'], false]],
      }),
      services: {
        Script: 'windows.services',
        Services: [...STD_SERVICES, svc('MSSQLSERVER', 'SQL Server (MSSQLSERVER)', 'Running', 'Auto', false, 'NT Service\\MSSQLSERVER')],
        Warnings: [],
      },
      platform: platOut(3, [...SERVER_FEATURES, 'BitLocker', 'EnhancedStorage', 'Failover-Clustering'], [
        ['SCSI', 'Standard NVM Express Controller', 'stornvme'],
        ['SCSI', 'Dell HBA330 Mini', 'lsi_sas3'],
        ['SCSI', 'Microsoft Storage Spaces Controller', 'spaceport'],
        ['IDE', 'Standard SATA AHCI Controller', 'storahci'],
      ]),
    },
  },

  // Windows Server 2022 in a workgroup: iSCSI and FC LUNs (remote disks), tagged VLAN.
  'ws2022-san-vlan': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2022 (workgroup), UEFI + Secure Boot, TPM 2.0, local RAID boot disk + iSCSI and Fibre Channel data LUNs, VLAN-tagged NIC',
    address: '192.168.60.22',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2022 Datacenter', version: '10.0.20348', ubr: 2849, name: 'file22', domain: 'WORKGROUP',
        joined: false, manufacturer: 'Lenovo', model: 'ThinkSystem SR650 V2', serial: 'SYN2022',
        cpu: [XEON(5), XEON(7)], memBytes: 512 * GiB, freeKb: 400 * 1024 * 1024, user: 'FILE22\\Administrator',
      }),
      firmware: fwOut({ type: 'UEFI', secureBoot: true, tpm: true, spec: ['2.0, 0, 1.59'] }),
      disks: {
        Script: 'windows.disks',
        Disks: [
          disk({ n: 0, uid: '600062B2061F1B802A1B2C3D4E5F6071', serial: '0071f6e5d4c3b2a1801b1f06b2620006', model: 'RAID 930-8i', bus: 'RAID', size: 480 * GiB, style: 'GPT', boot: true, system: true }),
          disk({ n: 1, uid: '600A098038304437522B4D6B78665A31', serial: '80DD7R+MkxfZ1', model: 'NETAPP LUN C-Mode', bus: 'iSCSI', size: 2 * 1024 * GiB, style: 'GPT', boot: false, system: false }),
          disk({ n: 2, uid: '60060E80222D3A0050402D3A00000123', serial: '50402D3A0123', model: 'HITACHI OPEN-V', bus: 'Fibre Channel', size: 4 * 1024 * GiB, style: 'GPT', boot: false, system: false }),
        ],
        Partitions: [
          part(0, 1, MiB, 260 * MiB, { gpt: GPT.esp }, [vol('d0000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, 261 * MiB, 16 * MiB, { gpt: GPT.msr }, []),
          part(0, 3, 277 * MiB, 480 * GiB - 278 * MiB, { gpt: GPT.basic }, ['C:\\', vol('d0000000-0000-0000-0000-000000000002')], { boot: true }),
          part(1, 2, 16 * MiB, 2 * 1024 * GiB - 17 * MiB, { gpt: GPT.basic }, ['E:\\', vol('d0000000-0000-0000-0000-000000000003')]),
          part(2, 2, 16 * MiB, 4 * 1024 * GiB - 17 * MiB, { gpt: GPT.basic }, ['F:\\', vol('d0000000-0000-0000-0000-000000000004')]),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }, { DiskIndex: 1, Type: 'GPT: Basic Data' }, { DiskIndex: 2, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #1', Drive: 'C:' }, { Partition: 'Disk #1, Partition #0', Drive: 'E:' }, { Partition: 'Disk #2, Partition #0', Drive: 'F:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('d0000000-0000-0000-0000-000000000001', null, '', 'FAT32', 260 * MiB, 230 * MiB),
          volume('d0000000-0000-0000-0000-000000000002', 'C', '', 'NTFS', 480 * GiB - 278 * MiB, 400 * GiB),
          volume('d0000000-0000-0000-0000-000000000003', 'E', 'Shares', 'NTFS', 2 * 1024 * GiB - 17 * MiB, 900 * GiB),
          volume('d0000000-0000-0000-0000-000000000004', 'F', 'Archive', 'ReFS', 4 * 1024 * GiB - 17 * MiB, 3000 * GiB),
        ],
        BitLocker: [bl('C:', 'FullyDecrypted', 'Off'), bl('E:', 'FullyDecrypted', 'Off'), bl('F:', 'FullyDecrypted', 'Off')],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [
          nic('Data', 'Mellanox ConnectX-4 Lx Ethernet Adapter', 3, 'B8-59-9F-00-11-22', 'Up', 2.5e10, 'mlx5.sys', 20),
          nic('iSCSI-A', 'Mellanox ConnectX-4 Lx Ethernet Adapter #2', 6, 'B8-59-9F-00-11-23', 'Up', 2.5e10, 'mlx5.sys', 0),
        ],
        ips: [[3, '192.168.60.22', 24], [6, '172.16.10.22', 24]],
        dns: [[3, ['192.168.60.1']], [6, []]],
        config: [[3, ['192.168.60.1'], false], [6, [], false]],
      }),
      services: { Script: 'windows.services', Services: [...STD_SERVICES, svc('MSiSCSI', 'Microsoft iSCSI Initiator Service', 'Running', 'Auto', false, 'LocalSystem')], Warnings: [] },
      platform: platOut(3, [...SERVER_FEATURES, 'FS-FileServer', 'Multipath-IO'], [
        ['SCSI', 'ThinkSystem RAID 930-8i 2GB Flash PCIe 12Gb Adapter', 'megasas35'],
        ['SCSI', 'Microsoft iSCSI Initiator', 'iScsiPrt'],
        ['SCSI', 'Emulex LightPulse LPe32002-M2-L, PCIe Fibre Channel Adapter', 'elxfc'],
      ]),
    },
  },

  // Windows Server 2016 with dynamic disks: MBR dynamic disk 1 (Win32_DiskPartition 'Logical Disk Manager') and
  // GPT dynamic disk 2 (LDM partition type GUIDs); mirrored volume E: spans both, simple volume F: on disk 1.
  'ws2016-dynamic-disks': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2016, BIOS boot, basic MBR boot disk + two dynamic disks (MBR and GPT) carrying a mirrored E: and a simple F:',
    address: '10.50.0.30',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2016 Standard', version: '10.0.14393', ubr: 7428, name: 'legacy-db', domain: 'corp.example.test',
        joined: true, manufacturer: 'Fujitsu', model: 'PRIMERGY RX2540 M1', serial: 'SYNDYN',
        cpu: [{ name: 'Intel(R) Xeon(R) CPU E5-2620 v3 @ 2.40GHz', cores: 6, logical: 12, load: 3 }], memBytes: 32 * GiB, freeKb: 20 * 1024 * 1024,
      }),
      firmware: fwOut({ type: 'Legacy', tpm: false }),
      disks: {
        Script: 'windows.disks',
        Disks: [
          disk({ n: 0, uid: '5000CCA02B1C0D10', serial: 'WD-SYN0001', model: 'WDC WD5003ABYZ-011FA0', bus: 'SATA', size: 500107862016, style: 'MBR', boot: true, system: true }),
          disk({ n: 1, uid: '5000CCA02B1C0D11', serial: 'WD-SYN0002', model: 'WDC WD1005FBYZ-01YCBB2', bus: 'SATA', size: 1000204886016, style: 'MBR', boot: false, system: false }),
          disk({ n: 2, uid: '5000CCA02B1C0D12', serial: 'WD-SYN0003', model: 'WDC WD1005FBYZ-01YCBB2', bus: 'SATA', size: 1000204886016, style: 'GPT', boot: false, system: false }),
        ],
        Partitions: [
          part(0, 1, MiB, 500 * MiB, { mbr: 7 }, [vol('e0000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, 501 * MiB, 500107862016 - 502 * MiB, { mbr: 7 }, ['C:\\', vol('e0000000-0000-0000-0000-000000000002')], { boot: true }),
          part(1, 1, 32256, 1000204886016 - 1 * MiB, { mbr: 66 }, []),
          part(2, 1, 17408, MiB, { gpt: GPT.ldmMeta }, []),
          part(2, 2, 129 * MiB, 1000204886016 - 130 * MiB, { gpt: GPT.ldmData }, []),
        ],
        DiskPartitions: [
          { DiskIndex: 0, Type: 'Installable File System' },
          { DiskIndex: 0, Type: 'Installable File System' },
          { DiskIndex: 1, Type: 'Logical Disk Manager' },
        ],
        DriveLinks: [
          { Partition: 'Disk #0, Partition #1', Drive: 'C:' },
          { Partition: 'Disk #1, Partition #0', Drive: 'E:' },
          { Partition: 'Disk #2, Partition #1', Drive: 'E:' },
          { Partition: 'Disk #1, Partition #0', Drive: 'F:' },
        ],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('e0000000-0000-0000-0000-000000000001', null, 'System Reserved', 'NTFS', 500 * MiB, 150 * MiB),
          volume('e0000000-0000-0000-0000-000000000002', 'C', '', 'NTFS', 500107862016 - 502 * MiB, 300 * GiB),
          volume('e0000000-0000-0000-0000-000000000003', 'E', 'Mirror', 'NTFS', 600 * GiB, 200 * GiB),
          volume('e0000000-0000-0000-0000-000000000004', 'F', 'Scratch', 'NTFS', 300 * GiB, 290 * GiB),
        ],
        BitLocker: [bl('C:', 'FullyDecrypted', 'Off'), bl('E:', 'FullyDecrypted', 'Off')],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [nic('Ethernet', 'Intel(R) I350 Gigabit Network Connection', 2, 'A0-36-9F-10-20-30', 'Up', 1e9, 'e1r65x64.sys', 0)],
        ips: [[2, '10.50.0.30', 24]],
        dns: [[2, ['10.50.0.10']]],
        config: [[2, ['10.50.0.1'], false]],
      }),
      services: { Script: 'windows.services', Services: STD_SERVICES, Warnings: [] },
      platform: platOut(3, SERVER_FEATURES, [['IDE', 'Standard SATA AHCI Controller', 'storahci']]),
    },
  },

  // Windows Server 2019 collected with a non-administrator account: storage, BitLocker, TPM and Secure Boot are denied.
  'ws2019-non-admin': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2019 collected as a non-admin (Remote Management Users): Get-Disk/Get-Partition/Get-BitLockerVolume/Get-Tpm/Win32_Tpm/Confirm-SecureBootUEFI denied',
    address: '10.40.0.31',
    outputs: {
      os: osOut({
        user: 'CORP\\inv-readonly', elevated: false,
        caption: 'Microsoft Windows Server 2019 Standard', version: '10.0.17763', ubr: 5458, name: 'web19', domain: 'corp.example.test',
        joined: true, manufacturer: 'Dell Inc.', model: 'PowerEdge R640', serial: 'SYNNOADM', cpu: [XEON(20)], memBytes: 64 * GiB, freeKb: 40 * 1024 * 1024,
      }),
      firmware: fwOut({
        type: 'UEFI', secureBoot: null, sbError: { Section: 'firmware', ...ACCESS_DENIED, Message: 'Access was denied.' }, tpm: null, spec: null,
        warnings: [{ Section: 'tpm', ...ACCESS_DENIED }, { Section: 'tpm', ...ACCESS_DENIED }],
      }),
      disks: {
        Script: 'windows.disks',
        Disks: null,
        Partitions: null,
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #1', Drive: 'C:' }],
        Warnings: [{ Section: 'disks', ...ACCESS_DENIED }, { Section: 'disks', ...ACCESS_DENIED }],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [volume('f0000000-0000-0000-0000-000000000002', 'C', '', 'NTFS', 558 * GiB, 400 * GiB)],
        BitLocker: null,
        BitLockerError: { Section: 'volumes', Reason: 'insufficient-privileges', Message: 'Access denied' },
        Warnings: [],
      },
      network: netOut({
        adapters: [nic('Ethernet', 'Intel(R) Ethernet Controller X550', 5, 'F8-F2-1E-01-02-03', 'Up', 1e10, 'ixs65x64.sys', null)],
        ips: [[5, '10.40.0.31', 24]],
        dns: [[5, ['10.40.0.10']]],
        config: [[5, ['10.40.0.1'], false]],
      }),
      services: { Script: 'windows.services', Services: STD_SERVICES, Warnings: [] },
      platform: platOut(3, [...SERVER_FEATURES, 'Web-Server'], [['IDE', 'Standard SATA AHCI Controller', 'storahci']]),
    },
  },

  // A "physical" registration that is really a VMware VM: virtual platform detected; one disk without any identifier.
  'ws2019-vmware-virtual': {
    _fixture: SYNTHETIC,
    scenario: 'Windows Server 2019 that is a VMware VM (SMBIOS VMware, Inc.), PVSCSI, vmxnet3 with DHCP, one disk without UniqueId/serial',
    address: '10.60.0.40',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows Server 2019 Standard', version: '10.0.17763', ubr: 6054, name: 'vmapp01', domain: 'corp.example.test',
        joined: true, manufacturer: 'VMware, Inc.', model: 'VMware7,1', serial: 'VMware-42 1a 2b 3c 4d 5e 6f 70-81 92 a3 b4 c5 d6 e7 f8',
        cpu: [{ name: 'Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz', cores: 2, logical: 2, load: 9 }, { name: 'Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz', cores: 2, logical: 2, load: 11 }],
        memBytes: 16 * GiB, freeKb: 8 * 1024 * 1024,
      }),
      firmware: fwOut({ type: 'UEFI', secureBoot: false, tpm: false }),
      disks: {
        Script: 'windows.disks',
        Disks: [
          disk({ n: 0, uid: '6000C29e1f2a3b4c5d6e7f8091a2b3c4', serial: null, model: 'VMware Virtual disk', bus: 'SAS', size: 80 * GiB, style: 'GPT', boot: true, system: true }),
          disk({ n: 1, uid: null, serial: '  ', model: 'VMware Virtual disk', bus: 'SAS', size: 200 * GiB, style: 'GPT', boot: false, system: false }),
        ],
        Partitions: [
          part(0, 1, MiB, 100 * MiB, { gpt: GPT.esp }, [vol('10000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, 101 * MiB, 16 * MiB, { gpt: GPT.msr }, []),
          part(0, 3, 117 * MiB, 80 * GiB - 118 * MiB, { gpt: GPT.basic }, ['C:\\', vol('10000000-0000-0000-0000-000000000002')], { boot: true }),
          part(1, 2, 16 * MiB, 200 * GiB - 17 * MiB, { gpt: GPT.basic }, ['D:\\', vol('10000000-0000-0000-0000-000000000003')]),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }, { DiskIndex: 1, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #1', Drive: 'C:' }, { Partition: 'Disk #1, Partition #0', Drive: 'D:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('10000000-0000-0000-0000-000000000001', null, '', 'FAT32', 100 * MiB, 70 * MiB),
          volume('10000000-0000-0000-0000-000000000002', 'C', '', 'NTFS', 80 * GiB - 118 * MiB, 40 * GiB),
          volume('10000000-0000-0000-0000-000000000003', 'D', 'Data', 'NTFS', 200 * GiB - 17 * MiB, 150 * GiB),
        ],
        BitLocker: [bl('C:', 'FullyDecrypted', 'Off'), bl('D:', 'FullyDecrypted', 'Off')],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [nic('Ethernet0', 'vmxnet3 Ethernet Adapter', 4, '00-50-56-AB-CD-EF', 'Up', 1e10, 'vmxnet3.sys', 0)],
        ips: [[4, '10.60.0.40', 24]],
        dns: [[4, ['10.60.0.10']]],
        config: [[4, ['10.60.0.1'], true]],
      }),
      services: { Script: 'windows.services', Services: [...STD_SERVICES, svc('VMTools', 'VMware Tools', 'Running', 'Auto', false, 'LocalSystem')], Warnings: [] },
      platform: platOut(3, SERVER_FEATURES, [['SCSI', 'VMware PVSCSI Controller', 'pvscsi'], ['IDE', 'Standard SATA AHCI Controller', 'storahci']]),
    },
  },

  // Client SKU (Windows 11 Pro): no roles/features; Get-WindowsFeature is not called.
  'win11-client-sku': {
    _fixture: SYNTHETIC,
    scenario: 'Windows 11 Pro workstation (ProductType 1), UEFI + Secure Boot, TPM 2.0, single NVMe disk, workgroup',
    address: '192.168.1.50',
    outputs: {
      os: osOut({
        caption: 'Microsoft Windows 11 Pro', version: '10.0.22631', productType: 1, ubr: 4460, name: 'ws-eng-01', domain: 'WORKGROUP',
        joined: false, manufacturer: 'HP', model: 'HP EliteDesk 800 G6 Desktop Mini PC', serial: 'SYNCLIENT', user: 'WS-ENG-01\\localadmin',
        cpu: [{ name: 'Intel(R) Core(TM) i7-10700T CPU @ 2.00GHz', cores: 8, logical: 16, load: 25 }], memBytes: 32 * GiB, freeKb: 16 * 1024 * 1024,
      }),
      firmware: fwOut({ type: 'UEFI', secureBoot: true, tpm: true, spec: ['2.0, 0, 1.38'] }),
      disks: {
        Script: 'windows.disks',
        Disks: [disk({ n: 0, uid: 'eui.0025385B91B0A1B2', serial: 'S4EWNX0R123456', model: 'SAMSUNG MZVLB512HBJQ-000H1', bus: 'NVMe', size: 512110190592, style: 'GPT', boot: true, system: true })],
        Partitions: [
          part(0, 1, MiB, 260 * MiB, { gpt: GPT.esp }, [vol('20000000-0000-0000-0000-000000000001')], { system: true }),
          part(0, 2, 261 * MiB, 16 * MiB, { gpt: GPT.msr }, []),
          part(0, 3, 277 * MiB, 512110190592 - 1300 * MiB, { gpt: GPT.basic }, ['C:\\', vol('20000000-0000-0000-0000-000000000002')], { boot: true }),
        ],
        DiskPartitions: [{ DiskIndex: 0, Type: 'GPT: System' }, { DiskIndex: 0, Type: 'GPT: Basic Data' }],
        DriveLinks: [{ Partition: 'Disk #0, Partition #2', Drive: 'C:' }],
        Warnings: [],
      },
      volumes: {
        Script: 'windows.volumes',
        Volumes: [
          volume('20000000-0000-0000-0000-000000000001', null, '', 'FAT32', 260 * MiB, 200 * MiB),
          volume('20000000-0000-0000-0000-000000000002', 'C', 'Windows', 'NTFS', 512110190592 - 1300 * MiB, 210 * GiB),
        ],
        BitLocker: [bl('C:', 'FullyEncrypted', 'On')],
        BitLockerError: null,
        Warnings: [],
      },
      network: netOut({
        adapters: [nic('Ethernet', 'Intel(R) Ethernet Connection (11) I219-LM', 11, '64-4E-D7-01-02-03', 'Up', 1e9, 'e1d68x64.sys', 0)],
        ips: [[11, '192.168.1.50', 24]],
        dns: [[11, ['192.168.1.1']]],
        config: [[11, ['192.168.1.1'], true]],
      }),
      services: { Script: 'windows.services', Services: STD_SERVICES, Warnings: [] },
      platform: platOut(1, null, [['SCSI', 'Standard NVM Express Controller', 'stornvme']]),
    },
  },
};

export function fixtureNames(): string[] {
  return Object.keys(FIXTURES);
}

export function loadFixture(name: string): WindowsFixture {
  const fx = FIXTURES[name];
  if (!fx) throw new Error(`no fixture ${name}`);
  return JSON.parse(JSON.stringify(fx)) as WindowsFixture;
}

/** What `ConvertTo-Json -Compress` prints for the synthetic output. */
export function stdoutOf(fx: WindowsFixture, key: ScriptKey): string {
  return JSON.stringify(fx.outputs[key]);
}

/** SHA-256 over the raw outputs in script order (independent recomputation for the assertions). */
export function expectedSha(fx: WindowsFixture): string {
  const h = createHash('sha256');
  for (const key of WINDOWS_INVENTORY_SCRIPT_ORDER) h.update(stdoutOf(fx, key), 'utf8');
  return h.digest('hex');
}

/** A read-only (source role) fake Windows host answering every inventory script from the fixture. */
export function fixtureHost(fx: WindowsFixture): FakeWinRmHost {
  const host = new FakeWinRmHost({ hostname: `host-${fx.address}`, addresses: [fx.address], failOnUnmatched: true });
  for (const key of WINDOWS_INVENTORY_SCRIPT_ORDER) host.on(WINDOWS_INVENTORY_SCRIPTS[key].id, { stdout: stdoutOf(fx, key) });
  return host;
}

/** Factory seam: every client the adapter asks for talks to `host`; connect options are recorded. */
export function factoryFor(host: FakeWinRmHost): { factory: WinRmClientFactory; calls: WinRmConnectOptions[] } {
  const calls: WinRmConnectOptions[] = [];
  const factory: WinRmClientFactory = (opts) => {
    calls.push(opts);
    return host.client({ username: opts.username, password: opts.password, port: opts.port ?? 5986, timeoutMs: (opts.timeoutSeconds ?? 30) * 1000 });
  };
  return { factory, calls };
}

/** Resolver that never touches DNS: fixed answers, records every lookup. */
export function fakeResolver(table: Record<string, string[]> = {}): { resolver: (h: string) => Promise<string[]>; lookups: string[] } {
  const lookups: string[] = [];
  return {
    lookups,
    resolver: async (h: string) => {
      lookups.push(h);
      const ips = table[h.toLowerCase()];
      if (!ips) throw new Error(`fake resolver: no entry for ${h}`);
      return ips;
    },
  };
}
