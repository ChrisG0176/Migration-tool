/**
 * M2-01: WindowsInventoryAdapter against fake Windows hosts (read-only source role) scripted from
 * SYNTHETIC fixtures (helpers/fixtures.ts; complemented by sanitised lab recordings in M2-07).
 * No real network: injected WinRM client factory / fake WS-Man transport and an injected DNS resolver.
 */
import type { PhysicalDiscoveryResultV1 } from '@pwt-ms/types';
import {
  WindowsInventoryAdapter,
  WindowsInventoryAdapterOptions,
  WINDOWS_INVENTORY_SCRIPTS,
  WINDOWS_INVENTORY_SCRIPT_ORDER,
  WINDOWS_INVENTORY_SCRIPT_VERSION,
} from '../../../src/adapters/windows-inventory.adapter';
import type { WinRmClientFactory } from '../../../src/adapters/hyperv.adapter';
import {
  DiscoveryAuthError,
  DiscoveryConnectionError,
  DiscoveryParseError,
  DiscoveryRemoteScriptError,
  DiscoveryTimeoutError,
  DiscoveryUnsupportedOsError,
  discoveryErrorTypeOf,
} from '../../../src/errors';
import { FakeWinRmHost, installFakeWinRmClients, installFakeWsmanTransport } from '../../fakes';
import {
  GPT, SYNTHETIC, expectedSha, factoryFor, fakeResolver, fixtureHost, fixtureNames, loadFixture, vol, WindowsFixture,
} from './helpers/fixtures';

const CREDS = { username: 'svc-inventory', password: 'fake-only-Pa55word!', domain: 'CORP' };
const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

function adapter(fx: WindowsFixture | string, host: FakeWinRmHost, extra: Partial<WindowsInventoryAdapterOptions> = {}) {
  const address = typeof fx === 'string' ? fx : fx.address;
  const { factory, calls } = factoryFor(host);
  // Never real DNS: names used by the fixtures resolve through a fixed table.
  const resolver = fakeResolver({ 'app16.corp.example.test': ['10.30.1.20'] }).resolver;
  return { a: new WindowsInventoryAdapter({ address, credentials: CREDS, clientFactory: factory, resolver, ...extra }), calls };
}

async function discoverFixture(name: string, mutate?: (fx: WindowsFixture) => void): Promise<{ r: PhysicalDiscoveryResultV1; host: FakeWinRmHost; fx: WindowsFixture }> {
  const fx = loadFixture(name);
  mutate?.(fx);
  const host = fixtureHost(fx);
  const r = await adapter(fx, host).a.discover();
  return { r, host, fx };
}

const reasons = (r: PhysicalDiscoveryResultV1) => r.warnings.map((w) => `${w.section}:${w.reason}`);

afterEach(() => jest.restoreAllMocks());

describe('WindowsInventoryAdapter.discover() — fixtures (synthetic)', () => {
  it('has the agreed fixture set, each labelled synthetic', () => {
    expect(fixtureNames().sort()).toEqual([
      'win11-client-sku', 'ws2012r2-bios-mbr', 'ws2016-dynamic-disks', 'ws2016-uefi-tpm12', 'ws2019-non-admin',
      'ws2019-uefi-sb-tpm2-bitlocker', 'ws2019-vmware-virtual', 'ws2022-san-vlan',
    ]);
    for (const n of fixtureNames()) expect(loadFixture(n)._fixture).toBe(SYNTHETIC);
  });

  it.each(fixtureNames())('%s: runs the seven read-only scripts in order through one client and returns the contract', async (name) => {
    const fx = loadFixture(name);
    const host = fixtureHost(fx);
    const { a, calls } = adapter(fx, host);
    const r = await a.discover();

    expect(r.schemaVersion).toBe(1);
    expect(r.scriptVersion).toBe(WINDOWS_INVENTORY_SCRIPT_VERSION);
    expect(r.os.family).toBe('windows');
    expect(r.lvm).toBeNull();
    expect(r.hypervGuestSupport).toBeNull();
    expect(r.rawOutputSha256).toBe(expectedSha(fx));

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ hostAddress: fx.address, scheme: 'https', port: 5986, verifyCert: true, timeoutSeconds: 30, username: 'svc-inventory', domain: 'CORP' });

    const ran = host.executedCommands();
    expect(ran).toHaveLength(WINDOWS_INVENTORY_SCRIPT_ORDER.length);
    WINDOWS_INVENTORY_SCRIPT_ORDER.forEach((k, i) => expect(ran[i].startsWith(`# pwt-script-id: ${WINDOWS_INVENTORY_SCRIPTS[k].id}\n`)).toBe(true));
    expect(host.role).toBe('source');
    expect(host.violations).toEqual([]);
    expect(() => host.assertOnlyReadOnlyCommands()).not.toThrow();

    // Every warning carries a contract reason and a sanitised message (no script text).
    for (const w of r.warnings) {
      expect(['insufficient-privileges', 'command-missing', 'command-failed', 'not-applicable']).toContain(w.reason);
      expect(w.message).not.toMatch(/\$ErrorActionPreference|pwt-script-id|ConvertTo-Json/);
    }
    // Partitions → volumes → disks are consistent.
    const volIds = new Set(r.volumes.map((v) => v.id));
    const diskKeys = new Set(r.disks.map((d) => d.key));
    expect(diskKeys.size).toBe(r.disks.length);
    for (const d of r.disks) for (const p of d.partitions) if (p.volumeId) expect(volIds.has(p.volumeId)).toBe(true);
    for (const v of r.volumes) for (const k of v.diskKeys) expect(diskKeys.has(k)).toBe(true);
  });

  it('ws2019 (UEFI, Secure Boot, TPM 2.0, BitLocker on D:): the whole result maps exactly', async () => {
    const { r, fx } = await discoverFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const d0 = 'disk:eui.36344730526021450025384500000001';
    const d1 = 'disk:5000C500A1B2C3D4';
    const size0 = 1600321314816;
    const size1 = 4000787030016;
    const expected: PhysicalDiscoveryResultV1 = {
      schemaVersion: 1,
      scriptVersion: 'windows-inventory/2026-11-19.1',
      os: {
        family: 'windows', name: 'Microsoft Windows Server 2019 Standard', version: '10.0.17763', build: '17763.5458',
        distributionId: null, kernelVersion: '10.0.17763', hostname: 'sql19', fqdn: 'sql19.corp.example.test',
        domain: 'corp.example.test', domainJoined: true, lastBootAt: '2026-11-02T05:10:00.0000000Z', installedAt: '2021-04-12T08:00:00.0000000Z',
      },
      hardware: {
        manufacturer: 'Dell Inc.', model: 'PowerEdge R740', serialNumber: 'SYN2019', isVirtual: false, virtualPlatform: null,
        cpuModel: 'Intel(R) Xeon(R) Gold 6230 CPU @ 2.10GHz', cpuSockets: 2, cpuCores: 40, cpuLogicalProcessors: 80,
        memoryBytes: 256 * GiB, architecture: 'x64',
      },
      firmware: { bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0' },
      disks: [
        {
          key: d0, number: 0, devicePath: '\\\\.\\PHYSICALDRIVE0', model: 'Dell Express Flash PM1725b 1.6TB AIC', serialNumber: 'S4K3NA0M600214',
          busType: 'NVMe', sizeBytes: size0, partitionStyle: 'gpt', isBoot: true, isSystem: true, isDynamic: false, isRemote: false,
          partitions: [
            { number: 1, offsetBytes: MiB, sizeBytes: 100 * MiB, type: GPT.esp, isBoot: false, isSystem: true, isEsp: true, volumeId: vol('c0000000-0000-0000-0000-000000000001') },
            { number: 2, offsetBytes: 101 * MiB, sizeBytes: 16 * MiB, type: GPT.msr, isBoot: false, isSystem: false, isEsp: false, volumeId: null },
            { number: 3, offsetBytes: 117 * MiB, sizeBytes: size0 - 1141 * MiB, type: GPT.basic, isBoot: true, isSystem: false, isEsp: false, volumeId: vol('c0000000-0000-0000-0000-000000000002') },
            { number: 4, offsetBytes: size0 - 1024 * MiB, sizeBytes: 1023 * MiB, type: GPT.recovery, isBoot: false, isSystem: false, isEsp: false, volumeId: vol('c0000000-0000-0000-0000-000000000003') },
          ],
        },
        {
          key: d1, number: 1, devicePath: '\\\\.\\PHYSICALDRIVE1', model: 'ST4000NM0035-1V4107', serialNumber: 'ZC1A2B3C',
          busType: 'SATA', sizeBytes: size1, partitionStyle: 'gpt', isBoot: false, isSystem: false, isDynamic: false, isRemote: false,
          partitions: [
            { number: 1, offsetBytes: 17 * MiB, sizeBytes: size1 - 18 * MiB, type: GPT.basic, isBoot: false, isSystem: false, isEsp: false, volumeId: vol('c0000000-0000-0000-0000-000000000004') },
          ],
        },
      ],
      volumes: [
        { id: vol('c0000000-0000-0000-0000-000000000001'), kind: 'partition', mountPoints: [], driveLetter: null, label: null, fileSystem: 'FAT32', sizeBytes: 100 * MiB, freeBytes: 68 * MiB, encryption: 'none', bitlockerProtectionStatus: null, diskKeys: [d0] },
        { id: vol('c0000000-0000-0000-0000-000000000002'), kind: 'partition', mountPoints: ['C:\\'], driveLetter: 'C', label: 'OS', fileSystem: 'NTFS', sizeBytes: size0 - 1141 * MiB, freeBytes: 1200 * GiB, encryption: 'none', bitlockerProtectionStatus: null, diskKeys: [d0] },
        { id: vol('c0000000-0000-0000-0000-000000000003'), kind: 'partition', mountPoints: [], driveLetter: null, label: 'Recovery', fileSystem: 'NTFS', sizeBytes: 1023 * MiB, freeBytes: 500 * MiB, encryption: 'none', bitlockerProtectionStatus: null, diskKeys: [d0] },
        { id: vol('c0000000-0000-0000-0000-000000000004'), kind: 'partition', mountPoints: ['D:\\', 'C:\\Mounts\\Data\\'], driveLetter: 'D', label: 'SQLData', fileSystem: 'ReFS', sizeBytes: size1 - 18 * MiB, freeBytes: 2500 * GiB, encryption: 'bitlocker', bitlockerProtectionStatus: null, diskKeys: [d1] },
      ],
      lvm: null,
      softwareRaid: [],
      storageControllers: [
        { name: 'Standard NVM Express Controller', driver: 'stornvme', type: 'NVMe' },
        { name: 'Dell HBA330 Mini', driver: 'lsi_sas3', type: 'SAS' },
        { name: 'Microsoft Storage Spaces Controller', driver: 'spaceport', type: null },
        { name: 'Standard SATA AHCI Controller', driver: 'storahci', type: 'SATA' },
      ],
      nics: [
        {
          name: 'SLOT 1 Port 1', description: 'Intel(R) Ethernet Converged Network Adapter X710', macAddress: '3C:FD:FE:AA:BB:01',
          ipAddresses: [{ address: '10.40.0.21', prefixLength: 24 }, { address: '2001:db8:40::21', prefixLength: 64 }],
          gateways: ['10.40.0.1'], dnsServers: ['10.40.0.10', '10.40.0.11', '2001:db8:40::10'], dhcpEnabled: false,
          speedMbps: 10000, connected: true, driver: 'i40ea68.sys', vlanId: null,
        },
        {
          name: 'NIC2', description: 'Broadcom NetXtreme Gigabit Ethernet', macAddress: '3C:FD:FE:AA:BB:02', ipAddresses: [], gateways: [],
          dnsServers: [], dhcpEnabled: null, speedMbps: null, connected: false, driver: 'b57nd60a.sys', vlanId: null,
        },
      ],
      services: [
        { name: 'LanmanServer', displayName: 'Server', state: 'running', startMode: 'automatic', account: 'LocalSystem' },
        { name: 'WinRM', displayName: 'Windows Remote Management (WS-Management)', state: 'running', startMode: 'automatic-delayed', account: 'NT AUTHORITY\\NetworkService' },
        { name: 'Spooler', displayName: 'Print Spooler', state: 'stopped', startMode: 'disabled', account: 'LocalSystem' },
        { name: 'W32Time', displayName: 'Windows Time', state: 'running', startMode: 'manual', account: 'NT AUTHORITY\\LocalService' },
        { name: 'MSSQLSERVER', displayName: 'SQL Server (MSSQLSERVER)', state: 'running', startMode: 'automatic', account: 'NT Service\\MSSQLSERVER' },
      ],
      installedFeatures: ['FileAndStorage-Services', 'Storage-Services', 'NET-Framework-45-Core', 'PowerShellRoot', 'PowerShell', 'WoW64-Support', 'BitLocker', 'EnhancedStorage', 'Failover-Clustering'],
      hypervGuestSupport: null,
      utilisation: { sampledAt: '2026-11-19T09:30:00.0000000Z', cpuLoadPercent: 20, memoryUsedBytes: 192 * GiB },
      collectedAs: { user: 'CORP\\svc-inventory', elevated: true },
      warnings: [],
      rawOutputSha256: expectedSha(fx),
    };
    expect(r).toEqual(expected);
  });

  it('ws2012r2 (BIOS/MBR): bios boot, Secure Boot false + not-applicable warning, no TPM, MBR type ids, BitLocker not installed → none', async () => {
    const { r } = await discoverFixture('ws2012r2-bios-mbr');
    expect(r.os).toMatchObject({ name: 'Microsoft Windows Server 2012 R2 Standard', version: '6.3.9600', build: '9600', domainJoined: true });
    expect(r.firmware).toEqual({ bootMode: 'bios', secureBootEnabled: false, tpmPresent: false, tpmVersion: null });
    expect(r.warnings).toEqual([
      { section: 'firmware', ref: null, reason: 'not-applicable', message: 'Secure Boot does not apply to BIOS (legacy) boot; reported as false' },
    ]);
    const [d] = r.disks;
    expect(d).toMatchObject({ key: 'disk:6C81F660D0B7F50028B4A3C80A1E2F33', partitionStyle: 'mbr', busType: 'RAID', isRemote: false, isDynamic: false });
    expect(d.partitions.map((p) => [p.type, p.isEsp, p.isSystem, p.isBoot])).toEqual([['7', false, true, false], ['7', false, false, true]]);
    expect(r.volumes.map((v) => [v.driveLetter, v.label, v.encryption, v.kind])).toEqual([[null, 'System Reserved', 'none', 'partition'], ['C', null, 'none', 'partition']]);
    expect(r.storageControllers.map((c) => c.type)).toEqual(['RAID', 'IDE']);
    expect(r.hardware).toMatchObject({ cpuSockets: 2, cpuCores: 16, cpuLogicalProcessors: 32, memoryBytes: 64 * GiB });
    expect(r.utilisation).toEqual({ sampledAt: '2026-11-19T09:30:00.0000000Z', cpuLoadPercent: 15, memoryUsedBytes: 32 * GiB });
    // IPv6 link-local is not inventory.
    expect(r.nics[0].ipAddresses).toEqual([{ address: '10.20.0.15', prefixLength: 24 }]);
    expect(r.nics[0].macAddress).toBe('14:FE:B5:0A:0B:0C');
    expect(r.services.map((s) => s.startMode)).toEqual(['automatic', 'disabled']);
  });

  it('ws2016 (UEFI, Secure Boot off, TPM 1.2): ESP detected from the GPT type GUID; disconnected NIC has no speed', async () => {
    const { r } = await discoverFixture('ws2016-uefi-tpm12');
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: false, tpmPresent: true, tpmVersion: '1.2' });
    expect(r.warnings).toEqual([]);
    expect(r.os.build).toBe('14393.7428');
    expect(r.disks[0].partitions.map((p) => p.isEsp)).toEqual([false, true, false, false]);
    expect(r.disks[0].partitions[1].volumeId).toBe(vol('b0000000-0000-0000-0000-000000000002'));
    expect(r.volumes.every((v) => v.encryption === 'none')).toBe(true);
    expect(r.nics[1]).toMatchObject({ name: 'Embedded LOM 1 Port 2', connected: false, speedMbps: null, dhcpEnabled: null, gateways: [] });
    expect(r.storageControllers).toEqual([{ name: 'Smart Array P440ar Controller', driver: 'HpSAMD', type: 'RAID' }]);
  });

  it('ws2022 (SAN LUNs, VLAN, workgroup): iSCSI/Fibre Channel disks are remote; workgroup is not a domain', async () => {
    const { r } = await discoverFixture('ws2022-san-vlan');
    expect(r.os).toMatchObject({ hostname: 'file22', domain: null, fqdn: null, domainJoined: false, build: '20348.2849' });
    expect(r.disks.map((d) => [d.busType, d.isRemote, d.isBoot])).toEqual([['RAID', false, true], ['iSCSI', true, false], ['FibreChannel', true, false]]);
    expect(r.nics[0].vlanId).toBe(20);
    expect(r.nics[0].speedMbps).toBe(25000);
    expect(r.nics[1].vlanId).toBeNull();
    expect(r.storageControllers.map((c) => c.type)).toEqual(['RAID', 'iSCSI', 'FibreChannel']);
    expect(r.collectedAs).toEqual({ user: 'FILE22\\Administrator', elevated: true });
    expect(r.warnings).toEqual([]);
  });

  it('dynamic disks: LDM detected from Win32_DiskPartition (MBR) and from the LDM GPT type GUIDs; multi-disk dynamic volume → softwareRaid (level null) + warning', async () => {
    const { r } = await discoverFixture('ws2016-dynamic-disks');
    const [k0, k1, k2] = r.disks.map((d) => d.key);
    expect(r.disks.map((d) => d.isDynamic)).toEqual([false, true, true]);
    const byLetter = (l: string) => r.volumes.find((v) => v.driveLetter === l)!;
    expect(byLetter('C')).toMatchObject({ kind: 'partition', diskKeys: [k0] });
    expect(byLetter('E')).toMatchObject({ kind: 'dynamic', diskKeys: [k1, k2], encryption: 'none', mountPoints: ['E:\\'] });
    expect(byLetter('F')).toMatchObject({ kind: 'dynamic', diskKeys: [k1], encryption: 'none' });
    expect(r.softwareRaid).toEqual([{ name: vol('e0000000-0000-0000-0000-000000000003'), level: null, state: null, memberDevices: [k1, k2] }]);
    expect(reasons(r)).toEqual(['firmware:not-applicable', 'raid:command-missing']);
    expect(r.warnings[1].ref).toBe(vol('e0000000-0000-0000-0000-000000000003'));
    expect(r.disks[2].partitions.map((p) => p.type)).toEqual([GPT.ldmMeta, GPT.ldmData]);
  });

  it('non-admin collection: denied sections become insufficient-privileges warnings with null/empty values; the run still returns', async () => {
    const { r } = await discoverFixture('ws2019-non-admin');
    expect(r.collectedAs).toEqual({ user: 'CORP\\inv-readonly', elevated: false });
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: null, tpmPresent: null, tpmVersion: null });
    expect(r.disks).toEqual([]);
    expect(r.volumes).toEqual([
      { id: vol('f0000000-0000-0000-0000-000000000002'), kind: 'other', mountPoints: ['C:\\'], driveLetter: 'C', label: null, fileSystem: 'NTFS', sizeBytes: 558 * GiB, freeBytes: 400 * GiB, encryption: 'unknown', bitlockerProtectionStatus: null, diskKeys: [] },
    ]);
    expect(reasons(r)).toEqual([
      'tpm:insufficient-privileges', 'tpm:insufficient-privileges', 'firmware:insufficient-privileges',
      'disks:insufficient-privileges', 'disks:insufficient-privileges', 'volumes:insufficient-privileges',
    ]);
    expect(r.warnings.find((w) => w.section === 'volumes')!.message).toMatch(/^BitLocker state could not be read \(encryption reported as 'unknown'\)/);
    // What could be read is still there.
    expect(r.os.hostname).toBe('web19');
    expect(r.nics).toHaveLength(1);
    expect(r.services).toHaveLength(4);
    expect(r.installedFeatures).toContain('Web-Server');
  });

  it('VMware VM registered as physical: isVirtual/vmware; a disk without UniqueId/serial falls back to its number with a warning', async () => {
    const { r } = await discoverFixture('ws2019-vmware-virtual');
    expect(r.hardware).toMatchObject({ manufacturer: 'VMware, Inc.', model: 'VMware7,1', isVirtual: true, virtualPlatform: 'vmware', cpuSockets: 2, cpuCores: 4 });
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: false, tpmPresent: false, tpmVersion: null });
    expect(r.disks.map((d) => [d.key, d.serialNumber])).toEqual([['disk:6000C29e1f2a3b4c5d6e7f8091a2b3c4', null], ['disk:number:1', null]]);
    expect(r.warnings).toEqual([
      { section: 'disks', ref: 'disk:number:1', reason: 'not-applicable', message: 'disk 1 reports neither UniqueId nor serial number; key falls back to the disk number, which can change between boots' },
    ]);
    expect(r.volumes.find((v) => v.driveLetter === 'D')!.diskKeys).toEqual(['disk:number:1']);
    expect(r.storageControllers.map((c) => c.type)).toEqual(['SCSI', 'SATA']);
    expect(r.nics[0]).toMatchObject({ dhcpEnabled: true, driver: 'vmxnet3.sys', macAddress: '00:50:56:AB:CD:EF' });
  });

  it('client SKU: installedFeatures null + not-applicable warning (Get-WindowsFeature is server-only)', async () => {
    const { r } = await discoverFixture('win11-client-sku');
    expect(r.os.name).toBe('Microsoft Windows 11 Pro');
    expect(r.installedFeatures).toBeNull();
    expect(r.warnings).toEqual([
      { section: 'features', ref: null, reason: 'not-applicable', message: 'client SKU: Windows roles/features (Get-WindowsFeature) exist only on server SKUs' },
    ]);
    expect(r.volumes.find((v) => v.driveLetter === 'C')!.encryption).toBe('bitlocker');
  });
});

describe('WindowsInventoryAdapter.discover() — null, never a default', () => {
  it('values the host did not report stay null (and gaps are warned)', async () => {
    const { r } = await discoverFixture('ws2019-uefi-sb-tpm2-bitlocker', (fx) => {
      const os = fx.outputs.os as Record<string, any>;
      os.Os = null;
      os.Cpu = null;
      os.Cs.TotalPhysicalMemory = null;
      os.UBR = null;
      os.Warnings = [{ Section: 'os', Reason: 'command-failed', Message: 'Invalid class' }, { Section: 'hardware', Reason: 'command-failed', Message: 'Invalid class' }];
      const fw = fx.outputs.firmware as Record<string, any>;
      fw.FirmwareType = null;
      fw.SecureBoot = null;
      fw.Tpm = { Present: true };
      fw.TpmSpec = [];
      const disks = fx.outputs.disks as Record<string, any>;
      disks.Disks[1].BusType = null;
      disks.Disks[1].Size = null;
      disks.Disks[1].PartitionStyle = null;
      const net = fx.outputs.network as Record<string, any>;
      net.Adapters[0].Status = null;
      net.Config = null;
      net.Warnings = [{ Section: 'nics', Reason: 'command-failed', Message: 'Invalid query' }];
    });
    expect(r.os).toMatchObject({ name: null, version: '10.0.17763', build: null, lastBootAt: null, installedAt: null, hostname: 'sql19' });
    expect(r.hardware).toMatchObject({ cpuModel: null, cpuSockets: null, cpuCores: null, cpuLogicalProcessors: null, memoryBytes: null, architecture: null });
    expect(r.firmware).toEqual({ bootMode: 'unknown', secureBootEnabled: null, tpmPresent: true, tpmVersion: null });
    expect(r.utilisation).toBeNull();
    expect(r.disks[1]).toMatchObject({ busType: null, isRemote: null, sizeBytes: null, partitionStyle: 'unknown' });
    expect(r.disks[1].partitions[0]).toMatchObject({ type: GPT.basic, isEsp: null });
    expect(r.nics[0]).toMatchObject({ connected: null, speedMbps: null, dhcpEnabled: null, gateways: [] });
    expect(reasons(r)).toEqual([
      'os:command-failed', 'hardware:command-failed', 'utilisation:command-failed', 'firmware:command-failed', 'tpm:command-failed', 'nics:command-failed',
    ]);
  });

  it('accepts PowerShell 5.1 single-element arrays that ConvertTo-Json unwrapped to an object', async () => {
    const { r } = await discoverFixture('ws2012r2-bios-mbr', (fx) => {
      const d = fx.outputs.disks as Record<string, any>;
      d.Disks = d.Disks[0];
      (fx.outputs.network as Record<string, any>).Adapters = (fx.outputs.network as Record<string, any>).Adapters[0];
    });
    expect(r.disks).toHaveLength(1);
    expect(r.nics).toHaveLength(1);
  });

  it('Get-BitLockerVolume missing while the feature list does not prove BitLocker absent → unknown + command-missing warning', async () => {
    const { r } = await discoverFixture('ws2012r2-bios-mbr', (fx) => {
      (fx.outputs.platform as Record<string, any>).Features = null;
      (fx.outputs.platform as Record<string, any>).Warnings = [{ Section: 'features', Reason: 'insufficient-privileges', Message: 'Access denied' }];
    });
    expect(r.volumes.every((v) => v.encryption === 'unknown')).toBe(true);
    expect(reasons(r)).toEqual(['firmware:not-applicable', 'volumes:command-missing', 'features:insufficient-privileges']);
  });

  it('UEFI firmware without Secure Boot support → false + not-applicable; boot mode from a successful Confirm-SecureBootUEFI when firmware_type is missing', async () => {
    const a = await discoverFixture('ws2016-uefi-tpm12', (fx) => {
      Object.assign(fx.outputs.firmware, { SecureBoot: null, SecureBootUnsupported: true, SecureBootError: { Section: 'firmware', Reason: 'command-failed', Message: 'Cmdlet not supported on this platform: 0xC0000002' } });
    });
    expect(a.r.firmware.secureBootEnabled).toBe(false);
    expect(reasons(a.r)).toEqual(['firmware:not-applicable']);
    const b = await discoverFixture('ws2016-uefi-tpm12', (fx) => Object.assign(fx.outputs.firmware, { FirmwareType: null, SecureBoot: true }));
    expect(b.r.firmware).toMatchObject({ bootMode: 'uefi', secureBootEnabled: true });
    expect(b.r.warnings).toEqual([]);
  });
});

describe('WindowsInventoryAdapter — typed failures', () => {
  const OLD = (version: string, extra: Record<string, unknown> = {}) => {
    const fx = loadFixture('ws2012r2-bios-mbr');
    Object.assign((fx.outputs.os as any).Os, { Version: version, Caption: 'Microsoft Windows Server 2008 R2 Standard' });
    Object.assign(fx.outputs.os, extra);
    return fx;
  };

  it('Windows 6.1 (Server 2008 R2) → DiscoveryUnsupportedOsError, stops after the first script', async () => {
    const fx = OLD('6.1.7601');
    const host = fixtureHost(fx);
    const err = await adapter(fx, host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryUnsupportedOsError);
    expect(discoveryErrorTypeOf(err)).toBe('unsupported-os');
    expect(err.message).toBe('Windows 6.1.7601 on 10.20.0.15 is older than 6.2 (Server 2012); not supported for inventory');
    expect(host.executedCommands()).toHaveLength(1);
  });

  it('PowerShell 2.0 host (hand-built legacy JSON line) → unsupported-os', async () => {
    const host = new FakeWinRmHost({ hostname: 'old', addresses: ['10.9.9.9'] }).on(WINDOWS_INVENTORY_SCRIPTS.os.id, {
      stdout: '{"Script":"windows.os","Legacy":true,"EnvOsVersion":"6.1.7601.65536"}',
    });
    const err = await adapter('10.9.9.9', host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryUnsupportedOsError);
    expect(err.message).toMatch(/PowerShell < 3\.0/);
  });

  it('Windows 6.2 (Server 2012) is accepted', async () => {
    const r = await adapter('10.20.0.15', fixtureHost(OLD('6.2.9200'))).a.discover();
    expect(r.os.version).toBe('6.2.9200');
  });

  it('auth failure → DiscoveryAuthError after exactly one attempt, no script runs', async () => {
    const host = fixtureHost(loadFixture('ws2016-uefi-tpm12')).failAlways('auth');
    const err = await adapter('10.30.1.20', host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(discoveryErrorTypeOf(err)).toBe('auth');
    expect(host.authAttempts).toBe(1);
    expect(host.executedCommands()).toEqual([]);
  });

  it('auth failure through the default factory (installFakeWinRmClients) → one attempt', async () => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const host = fixtureHost(fx).failAlways('auth');
    installFakeWinRmClients([host]);
    const err = await new WindowsInventoryAdapter({ address: fx.address, credentials: CREDS }).discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(host.authAttempts).toBe(1);
  });

  it('timeout → DiscoveryTimeoutError with the configured timeout', async () => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker')).failNext('timeout');
    const err = await adapter('10.40.0.21', host, { timeoutSeconds: 12 }).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryTimeoutError);
    expect(discoveryErrorTypeOf(err)).toBe('timeout');
    expect(err.timeoutMs).toBe(12000);
  });

  it('timeout in the middle (fourth script) → timeout, no partial inventory returned', async () => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker')).on(WINDOWS_INVENTORY_SCRIPTS.volumes.id, { fail: 'timeout' });
    const err = await adapter('10.40.0.21', host).a.discover().catch((e) => e);
    expect(discoveryErrorTypeOf(err)).toBe('timeout');
  });

  it('connection refused → DiscoveryConnectionError', async () => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker')).failAlways('connection-refused');
    const err = await adapter('10.40.0.21', host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(discoveryErrorTypeOf(err)).toBe('connection');
  });

  it('non-zero exit → DiscoveryRemoteScriptError with a short, script-free message', async () => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker')).on(WINDOWS_INVENTORY_SCRIPTS.disks.id, {
      exitCode: 1,
      stderr: "Get-Disk : Invalid property\r\nAt line:7 char:20\r\n+ $r.Disks=$null;try{$r.Disks=@(Get-Disk|ForEach-Object{",
    });
    const err = await adapter('10.40.0.21', host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryRemoteScriptError);
    expect(err.message).toBe('PowerShell exited 1: Get-Disk : Invalid property [script windows.disks]');
    expect(err.scriptId).toBe('windows.disks');
  });

  it.each([
    ['malformed JSON', 'network', () => '{"Script":"windows.network","Adapters":[', /output is not valid JSON \(\d+ bytes\)$/],
    ['output of another script', 'services', () => '{"Script":"windows.disks"}', /belongs to 'windows\.disks'/],
    ['empty output', 'platform', () => '  ', /empty output/],
    ['a wrong type', 'disks', (fx: WindowsFixture) => { const d = fx.outputs.disks as any; d.Disks[0].Size = '1TB'; return JSON.stringify(d); }, /Disks\[0\]\.Size is not a number or null/],
    ['a NIC without a name', 'network', (fx: WindowsFixture) => { const n = fx.outputs.network as any; n.Adapters[0].Name = null; return JSON.stringify(n); }, /Adapters\[0\]\.Name is not a non-empty string/],
  ] as const)('schema violation (%s) → DiscoveryParseError', async (_l, key, out, msg) => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const host = fixtureHost(fx).on(WINDOWS_INVENTORY_SCRIPTS[key].id, { stdout: out(fx) });
    const err = await adapter(fx, host).a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryParseError);
    expect(discoveryErrorTypeOf(err)).toBe('parse');
    expect(err.message).toMatch(msg);
  });

  it('never puts the password into an error message', async () => {
    const factory: WinRmClientFactory = () => ({
      executePowerShell: async () => {
        throw new Error(`connect failed for svc-inventory:${CREDS.password}@host`);
      },
    });
    const err = await new WindowsInventoryAdapter({ address: '10.1.1.1', credentials: CREDS, clientFactory: factory }).discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).not.toContain(CREDS.password);
    expect(err.message).toContain('***');
  });

  it('closes the client after success and after failure', async () => {
    const close = jest.fn();
    const mk = (h: FakeWinRmHost): WinRmClientFactory => () => {
      const c = h.client();
      return { executePowerShell: (s: string) => c.executePowerShell(s), close };
    };
    const fx = loadFixture('ws2016-uefi-tpm12');
    await new WindowsInventoryAdapter({ address: fx.address, credentials: CREDS, clientFactory: mk(fixtureHost(fx)), resolver: fakeResolver({ 'app16.corp.example.test': ['10.30.1.20'] }).resolver }).discover();
    await new WindowsInventoryAdapter({ address: '10.1.1.1', credentials: CREDS, clientFactory: mk(new FakeWinRmHost({ hostname: 'x' }).failAlways('auth')) }).discover().catch(() => undefined);
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe('WindowsInventoryAdapter — target policy (resolveAllowedTarget before any WinRM call)', () => {
  it.each(['127.0.0.1', '::1', 'localhost', '169.254.169.254', '0.0.0.0'])('refuses %s without creating a WinRM client', async (address) => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker'));
    const factory = jest.fn(factoryFor(host).factory);
    const { resolver, lookups } = fakeResolver();
    const a = new WindowsInventoryAdapter({ address, credentials: CREDS, clientFactory: factory, resolver });
    const err = await a.discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toMatch(/^Target refused by policy/);
    expect(factory).not.toHaveBeenCalled();
    expect(lookups).toEqual([]);
    expect(host.executedCommands()).toEqual([]);
    await expect(a.testConnection()).rejects.toBeInstanceOf(DiscoveryConnectionError);
    expect(factory).not.toHaveBeenCalled();
  });

  it('refuses a name that resolves to loopback (checked after DNS, via the injected resolver)', async () => {
    const host = fixtureHost(loadFixture('ws2019-uefi-sb-tpm2-bitlocker'));
    const factory = jest.fn(factoryFor(host).factory);
    const { resolver, lookups } = fakeResolver({ 'evil.corp.example.test': ['10.0.0.5', '127.0.0.1'] });
    const err = await new WindowsInventoryAdapter({ address: 'evil.corp.example.test', credentials: CREDS, clientFactory: factory, resolver }).discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toBe('Target refused by policy: evil.corp.example.test resolves to a loopback address');
    expect(lookups).toEqual(['evil.corp.example.test']);
    expect(factory).not.toHaveBeenCalled();
  });

  it('allowLoopback (development only) is passed through to the policy', async () => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const host = new FakeWinRmHost({ hostname: 'dev', addresses: ['127.0.0.1'] });
    for (const k of WINDOWS_INVENTORY_SCRIPT_ORDER) host.on(WINDOWS_INVENTORY_SCRIPTS[k].id, { stdout: JSON.stringify(fx.outputs[k]) });
    const { factory } = factoryFor(host);
    const r = await new WindowsInventoryAdapter({ address: '127.0.0.1', credentials: CREDS, clientFactory: factory, allowLoopback: true }).discover();
    expect(r.os.hostname).toBe('sql19');
  });

  it('a private name that resolves to private addresses is allowed; the registered name (not the IP) is connected to', async () => {
    const fx = loadFixture('ws2016-uefi-tpm12');
    const host = fixtureHost(fx);
    const { resolver, lookups } = fakeResolver({ 'app16.corp.example.test': ['10.30.1.20'] });
    const { a, calls } = adapter(fx, host, { resolver });
    await a.discover();
    expect(lookups).toEqual(['app16.corp.example.test']);
    expect(calls[0].hostAddress).toBe('app16.corp.example.test');
  });
});

describe('WindowsInventoryAdapter — transport options and the real WinRmClient', () => {
  it('http / custom port / verifyCert / timeouts are passed to the client factory', async () => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const { a, calls } = adapter(fx, fixtureHost(fx), { winrmScheme: 'http', port: 15985, verifyCert: false, timeoutSeconds: 45, commandTimeoutSeconds: 200 });
    await a.discover();
    expect(calls[0]).toMatchObject({ scheme: 'http', useHttps: false, port: 15985, verifyCert: false, timeoutSeconds: 45, commandTimeoutSeconds: 200 });
    const b = adapter(fx, fixtureHost(fx), { winrmScheme: 'http' });
    await b.a.discover();
    expect(b.calls[0].port).toBe(5985);
  });

  it('end to end with the REAL WinRmClient (NTLM over the WS-Man fake, -EncodedCommand, every script within the command-line limit)', async () => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    const host = fixtureHost(fx);
    const transport = installFakeWsmanTransport([host]);
    const r = await new WindowsInventoryAdapter({ address: fx.address, credentials: CREDS }).discover();
    expect(r.rawOutputSha256).toBe(expectedSha(fx));
    expect(r.firmware.tpmVersion).toBe('2.0');
    expect(transport.requests.every((x) => x.scheme === 'https' && x.port === 5986)).toBe(true);
    expect(transport.requests.filter((x) => x.authScheme === 'ntlm-authenticate' && x.action.endsWith('/Command'))).toHaveLength(WINDOWS_INVENTORY_SCRIPT_ORDER.length);
    expect(host.violations).toEqual([]);
  });
});

describe('WindowsInventoryAdapter.testConnection()', () => {
  it('returns hostname, OS name and elevation from the OS script only (hostKeyFingerprint is null on Windows)', async () => {
    const fx = loadFixture('ws2019-non-admin');
    const host = fixtureHost(fx);
    await expect(adapter(fx, host).a.testConnection()).resolves.toEqual({
      hostname: 'web19', osName: 'Microsoft Windows Server 2019 Standard', elevated: false, hostKeyFingerprint: null,
    });
    expect(host.executedCommands()).toHaveLength(1);
  });

  it.each([
    ['auth', DiscoveryAuthError],
    ['timeout', DiscoveryTimeoutError],
    ['connection-refused', DiscoveryConnectionError],
  ] as const)('%s → throws the typed error', async (kind, cls) => {
    const host = new FakeWinRmHost({ hostname: 'srv', addresses: ['10.2.2.2'] }).failAlways(kind);
    await expect(adapter('10.2.2.2', host).a.testConnection()).rejects.toBeInstanceOf(cls);
    expect(host.authAttempts).toBe(1);
  });

  it('Windows 6.1 → unsupported-os', async () => {
    const fx = loadFixture('ws2012r2-bios-mbr');
    (fx.outputs.os as any).Os.Version = '6.1.7601';
    await expect(adapter(fx, fixtureHost(fx)).a.testConnection()).rejects.toBeInstanceOf(DiscoveryUnsupportedOsError);
  });
});
