/**
 * LinuxInventoryAdapter: field mapping per distribution (SYNTHETIC fixtures, see fixtures/hosts.ts).
 */
import { LINUX_INVENTORY_SCRIPT_VERSION, normaliseMac } from '../../../src/adapters/linux-inventory.adapter';
import type { PhysicalDiscoveryResultV1 } from '@pwt-ms/types';
import { ALL_HV, GiB } from './fixtures/common';
import {
  CENTOS7_OLD_TOOLS, DEBIAN12, KVM_ROCKY9, RHEL8, RHEL9, SLES15, UBUNTU2004, UBUNTU2204, UBUNTU2204_NOSUDO, UBUNTU2404,
} from './fixtures/hosts';
import type { LinuxHostFixture } from './helpers/fake-linux-client';
import { makeAdapter } from './helpers/run';

const BOOT_ISO = new Date(1_793_000_000 * 1000).toISOString();
const NOW_ISO = new Date(1_795_000_000 * 1000).toISOString();

async function discover(f: LinuxHostFixture, useSudo = true): Promise<PhysicalDiscoveryResultV1> {
  const { adapter } = makeAdapter(f, { useSudo });
  return adapter.discover();
}
const vol = (r: PhysicalDiscoveryResultV1, id: string) => {
  const v = r.volumes.find((x) => x.id === id);
  if (!v) throw new Error(`volume ${id} not found in ${r.volumes.map((x) => x.id).join(', ')}`);
  return v;
};
const reasons = (r: PhysicalDiscoveryResultV1) => r.warnings.map((w) => `${w.section}:${w.ref ?? '-'}:${w.reason}`);

describe('LinuxInventoryAdapter mapping (synthetic fixtures)', () => {
  it('RHEL 9: UEFI + Secure Boot, TPM 2.0, LVM on NVMe, whole-disk PV, AD domain, sudo serial', async () => {
    const r = await discover(RHEL9);
    expect(r.schemaVersion).toBe(1);
    expect(r.scriptVersion).toBe(LINUX_INVENTORY_SCRIPT_VERSION);
    expect(r.os).toEqual({
      family: 'linux',
      name: 'Red Hat Enterprise Linux 9.3 (Plow)',
      version: '9.3',
      build: null,
      distributionId: 'rhel',
      kernelVersion: '5.14.0-362.8.1.el9_3.x86_64',
      hostname: 'rhel9-db01',
      fqdn: 'rhel9-db01.corp.example.com',
      domain: 'corp.example.com',
      domainJoined: true,
      lastBootAt: BOOT_ISO,
      installedAt: null,
    });
    expect(r.hardware).toEqual({
      manufacturer: 'Dell Inc.',
      model: 'PowerEdge R650',
      serialNumber: '7X9Y2Z3',
      isVirtual: false,
      virtualPlatform: null,
      cpuModel: 'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz',
      cpuSockets: 2,
      cpuCores: 64,
      cpuLogicalProcessors: 128,
      memoryBytes: 263_856_128 * 1024,
      architecture: 'x64',
    });
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0' });

    expect(r.disks.map((d) => d.key)).toEqual(['disk:wwn:0x5000c500d0e1f2a3', 'disk:wwn:eui.01000000000000005cd2e4a1b2c3d4e5']);
    const [sas, nvme] = r.disks;
    expect(sas).toMatchObject({ devicePath: '/dev/sda', busType: 'SAS', partitionStyle: 'raw', isBoot: false, isSystem: false, isDynamic: false, isRemote: false, partitions: [], number: null, serialNumber: 'ZA1B2C3D', sizeBytes: 4000787030016 });
    expect(nvme).toMatchObject({ devicePath: '/dev/nvme0n1', busType: 'NVMe', partitionStyle: 'gpt', isBoot: true, isSystem: true, model: 'Dell Ent NVMe P5600 MU U.2 1.6TB' });
    expect(nvme.partitions).toEqual([
      { number: 1, offsetBytes: 2048 * 512, sizeBytes: 629145600, type: 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b', isBoot: true, isSystem: false, isEsp: true, volumeId: '/dev/nvme0n1p1' },
      { number: 2, offsetBytes: 1230848 * 512, sizeBytes: 1073741824, type: '0fc63daf-8483-4772-8e79-3d69d8477de4', isBoot: false, isSystem: false, isEsp: false, volumeId: '/dev/nvme0n1p2' },
      { number: 3, offsetBytes: 3328000 * 512, sizeBytes: 1598617378816, type: 'e6d6d379-f507-44c2-a23c-238f2a3df928', isBoot: false, isSystem: true, isEsp: false, volumeId: null },
    ]);

    expect(r.volumes.map((v) => v.id).sort()).toEqual(
      ['/dev/mapper/data-pgdata', '/dev/mapper/rhel-home', '/dev/mapper/rhel-root', '/dev/mapper/rhel-swap', '/dev/nvme0n1p1', '/dev/nvme0n1p2'].sort(),
    );
    expect(vol(r, '/dev/mapper/rhel-root')).toEqual({
      id: '/dev/mapper/rhel-root', kind: 'lvm-lv', mountPoints: ['/'], driveLetter: null, label: null, fileSystem: 'xfs',
      sizeBytes: 75161927680, freeBytes: 75125227520 - 10737418240, encryption: 'none', bitlockerProtectionStatus: null, diskKeys: [nvme.key],
    });
    expect(vol(r, '/dev/mapper/rhel-swap')).toMatchObject({ mountPoints: [], fileSystem: 'swap', freeBytes: null });
    expect(vol(r, '/dev/mapper/data-pgdata').diskKeys).toEqual([sas.key]);
    expect(vol(r, '/dev/nvme0n1p1')).toMatchObject({ kind: 'partition', fileSystem: 'vfat', mountPoints: ['/boot/efi'] });

    expect(r.lvm).toEqual({
      volumeGroups: [
        { name: 'data', sizeBytes: 4000783007744, freeBytes: 1094893568, physicalVolumes: ['/dev/sda'] },
        { name: 'rhel', sizeBytes: 1598613635072, freeBytes: 0, physicalVolumes: ['/dev/nvme0n1p3'] },
      ],
      logicalVolumes: [
        { volumeGroup: 'rhel', name: 'home', sizeBytes: 1506275581952, devicePath: '/dev/mapper/rhel-home' },
        { volumeGroup: 'rhel', name: 'root', sizeBytes: 75161927680, devicePath: '/dev/mapper/rhel-root' },
        { volumeGroup: 'rhel', name: 'swap', sizeBytes: 17179869184, devicePath: '/dev/mapper/rhel-swap' },
        { volumeGroup: 'data', name: 'pgdata', sizeBytes: 3999688114176, devicePath: '/dev/mapper/data-pgdata' },
      ],
    });
    expect(r.softwareRaid).toEqual([]);
    expect(r.storageControllers).toEqual([
      { name: 'Intel Corporation C620 Series Chipset Family SATA Controller [AHCI mode]', driver: 'ahci', type: 'SATA' },
      { name: 'Broadcom / LSI Fusion-MPT 12GSAS/PCIe Secure SAS38xx', driver: 'mpt3sas', type: 'SAS' },
      { name: 'Intel Corporation NVMe Datacenter SSD [3DNAND, Beta Rock Controller]', driver: 'nvme', type: 'NVMe' },
    ]);

    expect(r.nics).toEqual([
      {
        name: 'eno12399np0', description: 'Broadcom Inc. and subsidiaries BCM57414 NetXtreme-E 10Gb/25Gb RDMA Ethernet Controller', macAddress: 'B4:96:91:AA:BB:01',
        ipAddresses: [{ address: '10.20.30.40', prefixLength: 24 }], gateways: ['10.20.30.1'], dnsServers: ['10.20.0.10', '10.20.0.11'],
        dhcpEnabled: false, speedMbps: 25000, connected: true, driver: 'bnxt_en', vlanId: null,
      },
      {
        name: 'eno12409np1', description: 'Broadcom Inc. and subsidiaries BCM57414 NetXtreme-E 10Gb/25Gb RDMA Ethernet Controller', macAddress: 'B4:96:91:AA:BB:02',
        ipAddresses: [], gateways: [], dnsServers: [], dhcpEnabled: null, speedMbps: null, connected: false, driver: 'bnxt_en', vlanId: null,
      },
      {
        name: 'eno12399np0.200', description: null, macAddress: 'B4:96:91:AA:BB:01', ipAddresses: [{ address: '10.200.0.5', prefixLength: 24 }],
        gateways: [], dnsServers: ['10.20.0.10', '10.20.0.11'], dhcpEnabled: false, speedMbps: 25000, connected: true, driver: null, vlanId: 200,
      },
    ]);
    expect(r.services).toEqual([
      { name: 'sshd', displayName: 'OpenSSH server daemon', state: 'running', startMode: 'enabled', account: null },
      { name: 'chronyd', displayName: 'NTP client/server', state: 'running', startMode: 'enabled', account: null },
      { name: 'kdump', displayName: 'Crash recovery kernel arming', state: 'failed', startMode: 'enabled', account: null },
      { name: 'nfs-server', displayName: 'NFS server and services', state: 'stopped', startMode: 'disabled', account: null },
      { name: 'systemd-journald', displayName: 'Journal Service', state: 'running', startMode: 'static', account: null },
    ]);
    expect(r.installedFeatures).toBeNull();
    expect(r.hypervGuestSupport).toEqual({ modulesLoaded: [], modulesAvailable: ALL_HV });
    expect(r.utilisation).toEqual({ sampledAt: NOW_ISO, cpuLoadPercent: 33.3, memoryUsedBytes: (263_856_128 - 200_000_000) * 1024 });
    expect(r.collectedAs).toEqual({ user: 'svc-inventory', elevated: true });
    expect(r.warnings).toEqual([]);
    expect(r.rawOutputSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('RHEL 8: BIOS/MBR, old lsblk JSON (string values, no PATH/MOUNTPOINTS), plain systemctl, root', async () => {
    const r = await discover(RHEL8, false);
    expect(r.os).toMatchObject({ hostname: 'rhel8-app02', fqdn: 'rhel8-app02.corp.example.com', version: '8.9', domain: null, domainJoined: false });
    expect(r.hardware).toMatchObject({ manufacturer: 'HPE', serialNumber: 'CZ29470ABC', cpuSockets: 1, cpuCores: 12, cpuLogicalProcessors: 24 });
    expect(r.firmware).toEqual({ bootMode: 'bios', secureBootEnabled: false, tpmPresent: false, tpmVersion: null });
    expect(r.disks).toHaveLength(1);
    const d = r.disks[0];
    expect(d).toMatchObject({ key: 'disk:wwn:0x600508b1001c7e6d', devicePath: '/dev/sda', model: 'MR416i-a Gen10+', partitionStyle: 'mbr', busType: 'SAS', isBoot: true, isSystem: true, sizeBytes: 479559942144 });
    expect(d.partitions.map((p) => [p.number, p.type, p.isBoot, p.isSystem, p.isEsp, p.volumeId])).toEqual([
      [1, '0x83', true, false, false, '/dev/sda1'],
      [2, '0x8e', false, true, false, null],
    ]);
    expect(vol(r, '/dev/mapper/rhel-root')).toMatchObject({ kind: 'lvm-lv', mountPoints: ['/'], freeBytes: 400000000000, diskKeys: [d.key] });
    expect(r.lvm?.volumeGroups).toEqual([{ name: 'rhel', sizeBytes: 478481104896, freeBytes: 0, physicalVolumes: ['/dev/sda2'] }]);
    expect(r.services.find((s) => s.name === 'sshd')).toEqual({ name: 'sshd', displayName: 'OpenSSH server daemon', state: 'running', startMode: 'enabled', account: null });
    expect(r.services.map((s) => s.name)).not.toContain('auditd');
    expect(r.nics[0]).toMatchObject({ name: 'eno1', dhcpEnabled: true, macAddress: '94:40:C9:11:22:33', gateways: ['10.20.30.1'] });
    expect(r.collectedAs).toEqual({ user: 'root', elevated: true });
    expect(r.warnings).toEqual([]);
  });

  it('Ubuntu 20.04: BIOS/MBR, serial-keyed SATA disk, placeholder serial → null, no TPM class → flagged', async () => {
    const r = await discover(UBUNTU2004);
    expect(r.os).toMatchObject({ name: 'Ubuntu 20.04.6 LTS', distributionId: 'ubuntu', hostname: 'u20-web01', fqdn: null, domainJoined: false, domain: null });
    expect(r.hardware.serialNumber).toBeNull(); // dmidecode returned '0123456789' (unprogrammed placeholder)
    expect(r.firmware).toEqual({ bootMode: 'bios', secureBootEnabled: false, tpmPresent: null, tpmVersion: null });
    expect(r.disks.map((d) => d.key)).toEqual(['disk:serial:S3Z9NB0K123456X']); // sr0 (rom) is not a disk
    expect(r.disks[0]).toMatchObject({ partitionStyle: 'mbr', busType: 'SATA', isBoot: true, isSystem: true });
    expect(vol(r, '/dev/sda1')).toMatchObject({ label: 'cloudimg-rootfs', fileSystem: 'ext4', freeBytes: 491000000000 - 41000000000 });
    expect(r.lvm).toEqual({ volumeGroups: [], logicalVolumes: [] });
    expect(r.nics[0]).toMatchObject({ dnsServers: ['192.168.10.1'], dhcpEnabled: true });
    expect(r.services.find((s) => s.name === 'ufw')?.state).toBe('exited');
    expect(r.hypervGuestSupport?.modulesAvailable).toEqual(ALL_HV);
    expect(r.collectedAs).toEqual({ user: 'ubuntu', elevated: true });
    expect(reasons(r)).toEqual(['tpm:-:command-failed']);
  });

  it('Ubuntu 22.04: UEFI, Secure Boot off read from efivars (mokutil missing), TPM 2.0 via tpmrm0, resolvectl per link', async () => {
    const r = await discover(UBUNTU2204);
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: false, tpmPresent: true, tpmVersion: '2.0' });
    expect(r.hardware.serialNumber).toBe('CZJ2340XYZ');
    expect(r.os.fqdn).toBe('u22-files01.branch.example.net');
    const [eno1, eno2] = r.nics;
    expect(eno1).toMatchObject({
      macAddress: '5C:BA:2C:0A:0B:0C',
      ipAddresses: [{ address: '172.16.5.20', prefixLength: 24 }, { address: '2001:db8:5::20', prefixLength: 64 }],
      gateways: ['172.16.5.1', 'fe80::1'],
      dnsServers: ['172.16.5.2', '172.16.5.3'],
      dhcpEnabled: true,
    });
    expect(eno2).toMatchObject({ connected: false, dnsServers: [], speedMbps: null });
    expect(r.lvm?.logicalVolumes).toEqual([{ volumeGroup: 'ubuntu-vg', name: 'ubuntu-lv', sizeBytes: 107374182400, devicePath: '/dev/mapper/ubuntu--vg-ubuntu--lv' }]);
    expect(vol(r, '/dev/mapper/ubuntu--vg-ubuntu--lv').kind).toBe('lvm-lv');
    expect(r.warnings).toEqual([]);
  });

  it('Ubuntu 24.04: LUKS → LVM → ext4 root is reported as encrypted, with the partition and disk resolved through the chain', async () => {
    const r = await discover(UBUNTU2404);
    expect(r.firmware).toEqual({ bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0' });
    const root = vol(r, '/dev/mapper/ubuntu--vg-ubuntu--lv');
    expect(root).toMatchObject({ kind: 'lvm-lv', encryption: 'luks', mountPoints: ['/'], diskKeys: ['disk:wwn:eui.3634463052601234002538ee00000001'] });
    expect(vol(r, '/dev/nvme0n1p2').encryption).toBe('none');
    expect(r.volumes.map((v) => v.id)).not.toContain('/dev/mapper/dm_crypt-0'); // container, not a volume
    const p3 = r.disks[0].partitions[2];
    expect(p3).toMatchObject({ number: 3, volumeId: '/dev/mapper/ubuntu--vg-ubuntu--lv', isSystem: true, isBoot: false });
    expect(r.disks[0].partitions[0]).toMatchObject({ isEsp: true, isBoot: true });
    expect(r.lvm?.volumeGroups[0].physicalVolumes).toEqual(['/dev/mapper/dm_crypt-0']);
    expect(r.os.fqdn).toBeNull(); // `hostname -f` returned a short name
    expect(r.warnings).toEqual([]);
  });

  it('Debian 12: mdadm RAID1 arrays from /proc/mdstat + mdadm --detail, volumes spanning both disks', async () => {
    const r = await discover(DEBIAN12);
    expect(r.softwareRaid).toEqual([
      { name: '/dev/md1', level: 'raid1', state: 'clean', memberDevices: ['/dev/sdb3', '/dev/sda3'] },
      { name: '/dev/md0', level: 'raid1', state: 'clean', memberDevices: ['/dev/sdb2', '/dev/sda2'] },
    ]);
    const keys = ['disk:wwn:0x50014ee2b1a2c3d4', 'disk:wwn:0x50014ee2b1a2c3e5'];
    expect(r.disks.map((d) => d.key)).toEqual(keys);
    for (const d of r.disks) {
      expect(d).toMatchObject({ partitionStyle: 'gpt', busType: 'SATA', isBoot: true, isSystem: true, isDynamic: false });
      expect(d.partitions.map((p) => [p.number, p.isEsp, p.isBoot, p.volumeId])).toEqual([
        [1, false, false, null],
        [2, false, true, '/dev/md0'],
        [3, false, false, '/dev/md1'],
      ]);
    }
    const md0 = vol(r, '/dev/md0');
    expect(md0).toMatchObject({ kind: 'md-raid', fileSystem: 'ext4', mountPoints: ['/'], freeBytes: 1951000000000 - 451000000000 });
    expect([...md0.diskKeys].sort()).toEqual(keys);
    expect(vol(r, '/dev/md1')).toMatchObject({ kind: 'md-raid', fileSystem: 'swap' });
    expect(r.volumes.filter((v) => v.id === '/dev/md0')).toHaveLength(1); // listed once though lsblk shows it under both members
    expect(r.lvm).toEqual({ volumeGroups: [], logicalVolumes: [] });
    expect(r.warnings).toEqual([]);
  });

  it('SLES 15: btrfs subvolume mounts collapse into one volume; RAID controller virtual disk; lvm2 missing → null + warning', async () => {
    const r = await discover(SLES15);
    expect(r.os).toMatchObject({ name: 'SUSE Linux Enterprise Server 15 SP5', version: '15.5', distributionId: 'sles' });
    const d = r.disks[0];
    expect(d).toMatchObject({ key: 'disk:wwn:0x6f4ee080512a3b002c9d0e1f2a3b4c5d', serialNumber: null, busType: null, isRemote: null, isBoot: true, isSystem: true });
    const btrfs = vol(r, '/dev/sda2');
    expect(btrfs.fileSystem).toBe('btrfs');
    expect(btrfs.mountPoints).toEqual(expect.arrayContaining(['/', '/home', '/.snapshots', '/var']));
    expect(btrfs.freeBytes).toBe(925000000000 - 125000000000);
    expect(r.volumes.filter((v) => v.fileSystem === 'btrfs')).toHaveLength(1);
    expect(r.storageControllers).toEqual([{ name: 'Broadcom / LSI MegaRAID 12GSAS/PCIe Secure SAS39xx', driver: 'megaraid_sas', type: 'RAID' }]);
    expect(r.hypervGuestSupport).toEqual({ modulesLoaded: ['hv_vmbus', 'hv_utils'], modulesAvailable: ALL_HV });
    expect(r.softwareRaid).toEqual([]);
    expect(r.lvm).toBeNull();
    expect(reasons(r)).toEqual(['lvm:-:command-missing']);
  });

  it('KVM guest: isVirtual/kvm, virtio disk without WWN/serial keyed by path with a not-applicable warning', async () => {
    const r = await discover(KVM_ROCKY9);
    expect(r.hardware).toMatchObject({ isVirtual: true, virtualPlatform: 'kvm', manufacturer: 'QEMU', serialNumber: null, cpuSockets: 2, cpuCores: 2 });
    expect(r.disks[0]).toMatchObject({ key: 'disk:path:vda', busType: 'Virtual', isRemote: false, partitionStyle: 'mbr' });
    expect(r.os).toMatchObject({ hostname: 'rocky-vm7', fqdn: null, distributionId: 'rocky' });
    expect(r.nics[0]).toMatchObject({ speedMbps: null, driver: 'virtio_net', description: null, macAddress: '52:54:00:AB:CD:EF' });
    expect(r.warnings).toEqual([{ section: 'disks', ref: 'disk:path:vda', reason: 'not-applicable', message: expect.stringMatching(/no WWN or serial/) }]);
  });

  it('CentOS 7 old tooling: lsblk -P, plain ip/lscpu/df fallbacks; missing lsblk columns give nulls, not guesses', async () => {
    const r = await discover(CENTOS7_OLD_TOOLS);
    expect(r.hardware).toMatchObject({ cpuSockets: 2, cpuCores: 12, cpuLogicalProcessors: 24, cpuModel: 'Intel(R) Xeon(R) CPU E5-2620 v3 @ 2.40GHz' });
    const d = r.disks[0];
    expect(d).toMatchObject({ key: 'disk:path:sda', devicePath: '/dev/sda', model: 'ServeRAID M5210', serialNumber: null, partitionStyle: 'unknown', busType: null, isRemote: null, isBoot: true, isSystem: true });
    expect(d.partitions.map((p) => [p.number, p.type, p.isEsp])).toEqual([[1, null, null], [2, null, null]]);
    expect(vol(r, '/dev/mapper/centos-root')).toMatchObject({ kind: 'lvm-lv', freeBytes: 40000000000, mountPoints: ['/'] });
    expect(r.lvm?.volumeGroups[0]).toEqual({ name: 'centos', sizeBytes: 298361339904, freeBytes: 4194304, physicalVolumes: ['/dev/sda2'] });
    expect(r.nics).toEqual([
      expect.objectContaining({ name: 'eno1', macAddress: '08:94:EF:01:02:03', ipAddresses: [{ address: '10.20.40.7', prefixLength: 24 }], dhcpEnabled: false, gateways: ['10.20.40.1'], vlanId: null }),
      expect.objectContaining({ name: 'eno1.300', vlanId: 300, dhcpEnabled: true, ipAddresses: [{ address: '10.30.0.7', prefixLength: 24 }] }),
    ]);
    expect(r.services.find((s) => s.name === 'kdump')?.state).toBe('failed');
    expect(reasons(r)).toEqual(['tpm:-:command-failed', 'disks:disk:path:sda:command-missing']);
  });

  it('no sudo and useSudo=false: partial result with insufficient-privileges warnings, LVM rebuilt from lsblk with unknown VG sizes', async () => {
    const r = await discover(UBUNTU2204_NOSUDO, false);
    expect(r.collectedAs).toEqual({ user: 'auditor', elevated: false });
    expect(r.hardware.serialNumber).toBeNull();
    expect(r.lvm).toEqual({
      volumeGroups: [{ name: 'ubuntu-vg', sizeBytes: null, freeBytes: null, physicalVolumes: ['/dev/nvme0n1p3'] }],
      logicalVolumes: [{ volumeGroup: 'ubuntu-vg', name: 'ubuntu-lv', sizeBytes: 107374182400, devicePath: '/dev/mapper/ubuntu--vg-ubuntu--lv' }],
    });
    expect(reasons(r)).toEqual(['hardware:serialNumber:insufficient-privileges', 'lvm:-:insufficient-privileges']);
    expect(r.warnings.every((w) => /needs root/.test(w.message))).toBe(true);
    // Everything readable without root is still there.
    expect(r.disks).toHaveLength(1);
    expect(r.firmware.bootMode).toBe('uefi');
  });

  it('useSudo=true but sudo asks for a password: warnings name the refusal, elevated=false, never a failure', async () => {
    const r = await discover(UBUNTU2204_NOSUDO, true);
    expect(r.collectedAs.elevated).toBe(false);
    expect(reasons(r)).toEqual(['hardware:serialNumber:insufficient-privileges', 'lvm:-:insufficient-privileges']);
    expect(r.warnings.every((w) => /sudo -n was refused/.test(w.message))).toBe(true);
  });

  it('missing tools yield null / empty with command-missing warnings, never defaults', async () => {
    const sections = { ...RHEL9.sections };
    for (const k of ['lscpu', 'lspci', 'pcisys', 'services', 'virt', 'ip_addr', 'realm', 'adtools', 'sb_mokutil', 'sb_efivar', 'hv_available']) delete sections[k];
    const r = await discover({ ...RHEL9, sections });
    expect(r.hardware).toMatchObject({ cpuModel: null, cpuSockets: null, cpuCores: null, cpuLogicalProcessors: null, isVirtual: null, virtualPlatform: null });
    expect(r.firmware.secureBootEnabled).toBeNull();
    expect(r.os.domainJoined).toBeNull();
    expect(r.storageControllers).toEqual([]);
    expect(r.services).toEqual([]);
    expect(r.nics).toEqual([]);
    expect(r.hypervGuestSupport).toBeNull();
    expect(reasons(r)).toEqual(
      expect.arrayContaining([
        'hardware:cpu:command-missing', 'hardware:isVirtual:command-missing', 'firmware:secureBoot:command-missing', 'storage-controllers:-:command-missing',
        'services:-:command-missing', 'nics:-:command-missing', 'os:domain:command-failed', 'hyperv-guest:-:command-missing',
      ]),
    );
    expect(r.warnings.every((w) => w.reason !== 'not-applicable')).toBe(true); // real gaps make the run partial
  });

  it('rawOutputSha256 is stable for identical output and changes when the output changes', async () => {
    const a = await discover(RHEL8, false);
    const b = await discover(RHEL8, false);
    const c = await discover({ ...RHEL8, sections: { ...RHEL8.sections, hostname: { stdout: 'other\n', rc: 0 } } }, false);
    expect(a.rawOutputSha256).toBe(b.rawOutputSha256);
    expect(c.rawOutputSha256).not.toBe(a.rawOutputSha256);
  });

  it('normalises MAC addresses to upper-case colon form and drops all-zero MACs', () => {
    expect(normaliseMac('b4:96:91:aa:bb:01')).toBe('B4:96:91:AA:BB:01');
    expect(normaliseMac('B4-96-91-AA-BB-01')).toBe('B4:96:91:AA:BB:01');
    expect(normaliseMac('00:00:00:00:00:00')).toBeNull();
    expect(normaliseMac(null)).toBeNull();
  });

  it('memory sizes are bytes', async () => {
    const r = await discover(RHEL8, false);
    expect(r.hardware.memoryBytes! / GiB).toBeCloseTo(62.5, 1);
  });
});
