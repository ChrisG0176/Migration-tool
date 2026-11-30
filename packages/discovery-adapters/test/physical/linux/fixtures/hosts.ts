/**
 * SYNTHETIC Linux host fixtures for LinuxInventoryAdapter tests (backlog M2-02).
 *
 * Every output below is hand-written in the format of the tool versions each distribution ships
 * (see the notes per fixture). No value comes from a real machine; serials, WWNs, MACs, addresses and
 * names are invented. Real-host confirmation is M2-07.
 */
import type { LinuxHostFixture, SectionOut } from '../helpers/fake-linux-client';
import {
  ALL_HV, GiB, MiB, STANDARD_SERVICES, STANDARD_UNIT_FILES, adtoolsNone, dmi, efi, emptyJsonList, fail, hvAvailable, hvLoaded,
  hvLoadedNone, id, ipAddrJson, lscpuJsonFlat, lscpuJsonNested, lscpuPlain, lspci, lvsJson, mdstatNone, meminfo, missing, mokutil,
  netsys, noEfivar, ok, osRelease, pvsJson, realmEmpty, realmJoined, resolvConf, routeJson, sbEfivar, servicesJson, servicesPlain,
  sysblock, tpm2, tpmAbsent, uname, unitFiles, util, virt, virtNone, vgsJson,
} from './common';

const lsblkJson = (blockdevices: unknown[], stderr = ''): SectionOut => ({ stdout: JSON.stringify({ blockdevices }, null, 3) + '\n', stderr, rc: 0 });
const findmntJson = (rows: { source: string; target: string; fstype: string; size: number; used: number; avail: number }[]): SectionOut =>
  ok(
    JSON.stringify({
      filesystems: [
        { source: 'proc', target: '/proc', fstype: 'proc', size: 0, used: 0, avail: 0 },
        { source: 'tmpfs', target: '/run', fstype: 'tmpfs', size: 3 * GiB, used: 10 * MiB, avail: 3 * GiB - 10 * MiB },
        ...rows,
      ],
    }) + '\n',
  );

const BOOT_EPOCH = 1_793_000_000; // 2026-10-26T...Z
const NOW_EPOCH = 1_795_000_000;

const ESP = 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b';
const LINUX_FS = '0fc63daf-8483-4772-8e79-3d69d8477de4';
const LINUX_LVM = 'e6d6d379-f507-44c2-a23c-238f2a3df928';
const LINUX_RAID = 'a19d880f-05fc-4d3b-a006-743f0f84911e';
const BIOS_BOOT = '21686148-6449-6e6f-744e-656564454649';

// ─── RHEL 9.3: UEFI + Secure Boot, TPM 2.0, LVM on NVMe + whole-disk PV on SAS, AD-joined, sudo user ───
// util-linux 2.37 (MOUNTPOINTS, PATH), systemd 252 (json), iproute2 6.x (-j), no systemd-resolved.

export const RHEL9: LinuxHostFixture = {
  synthetic: true,
  description: 'RHEL 9.3, Dell PowerEdge R650, UEFI+SB, LVM, sudo user',
  uid: 1001,
  user: 'svc-inventory',
  sudo: 'nopasswd',
  sections: {
    uname: uname('5.14.0-362.8.1.el9_3.x86_64'),
    id: id(1001, 'svc-inventory'),
    hostname: ok('rhel9-db01.corp.example.com\n'),
    hostname_f: ok('rhel9-db01.corp.example.com\n'),
    os_release: osRelease({ NAME: 'Red Hat Enterprise Linux', VERSION: '9.3 (Plow)', ID: 'rhel', ID_LIKE: 'fedora', VERSION_ID: '9.3', PRETTY_NAME: 'Red Hat Enterprise Linux 9.3 (Plow)' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(263_856_128, 200_000_000),
    lscpu: lscpuJsonNested('Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz', 2, 32, 2),
    dmi: dmi('Dell Inc.', 'PowerEdge R650', 'denied'),
    virt: virtNone(),
    efi: efi('uefi'),
    sb_mokutil: mokutil(true),
    sb_efivar: sbEfivar(true),
    tpm: tpm2(),
    lsblk: lsblkJson([
      {
        name: 'sda', kname: 'sda', path: '/dev/sda', type: 'disk', size: 4000787030016, model: 'ST4000NM0025', serial: 'ZA1B2C3D', wwn: '0x5000c500d0e1f2a3',
        tran: 'sas', pttype: null, parttype: null, fstype: 'LVM2_member', label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'data-pgdata', kname: 'dm-3', path: '/dev/mapper/data-pgdata', type: 'lvm', size: 3999688114176, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'xfs', label: null, mountpoints: ['/var/lib/pgsql'], pkname: 'sda', rm: false },
        ],
      },
      {
        name: 'nvme0n1', kname: 'nvme0n1', path: '/dev/nvme0n1', type: 'disk', size: 1600321314816, model: 'Dell Ent NVMe P5600 MU U.2 1.6TB', serial: 'PHAB1234005K1P6AGN', wwn: 'eui.01000000000000005cd2e4a1b2c3d4e5',
        tran: 'nvme', pttype: 'gpt', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'nvme0n1p1', kname: 'nvme0n1p1', path: '/dev/nvme0n1p1', type: 'part', size: 629145600, model: null, serial: null, wwn: 'eui.01000000000000005cd2e4a1b2c3d4e5', tran: 'nvme', pttype: 'gpt', parttype: ESP, fstype: 'vfat', label: null, mountpoints: ['/boot/efi'], pkname: 'nvme0n1', rm: false },
          { name: 'nvme0n1p2', kname: 'nvme0n1p2', path: '/dev/nvme0n1p2', type: 'part', size: 1073741824, model: null, serial: null, wwn: 'eui.01000000000000005cd2e4a1b2c3d4e5', tran: 'nvme', pttype: 'gpt', parttype: LINUX_FS, fstype: 'xfs', label: null, mountpoints: ['/boot'], pkname: 'nvme0n1', rm: false },
          {
            name: 'nvme0n1p3', kname: 'nvme0n1p3', path: '/dev/nvme0n1p3', type: 'part', size: 1598617378816, model: null, serial: null, wwn: 'eui.01000000000000005cd2e4a1b2c3d4e5', tran: 'nvme', pttype: 'gpt', parttype: LINUX_LVM, fstype: 'LVM2_member', label: null, mountpoints: [null], pkname: 'nvme0n1', rm: false,
            children: [
              { name: 'rhel-root', kname: 'dm-0', path: '/dev/mapper/rhel-root', type: 'lvm', size: 75161927680, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'xfs', label: null, mountpoints: ['/'], pkname: 'nvme0n1p3', rm: false },
              { name: 'rhel-swap', kname: 'dm-1', path: '/dev/mapper/rhel-swap', type: 'lvm', size: 17179869184, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'swap', label: null, mountpoints: ['[SWAP]'], pkname: 'nvme0n1p3', rm: false },
              { name: 'rhel-home', kname: 'dm-2', path: '/dev/mapper/rhel-home', type: 'lvm', size: 1506275581952, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'xfs', label: null, mountpoints: ['/home'], pkname: 'nvme0n1p3', rm: false },
            ],
          },
        ],
      },
    ]),
    sysblock: sysblock([['dm-0', '', ''], ['dm-1', '', ''], ['dm-2', '', ''], ['dm-3', '', ''], ['nvme0n1', '', ''], ['nvme0n1p1', 1, 2048], ['nvme0n1p2', 2, 1230848], ['nvme0n1p3', 3, 3328000], ['sda', '', '']]),
    findmnt: findmntJson([
      { source: '/dev/mapper/rhel-root', target: '/', fstype: 'xfs', size: 75125227520, used: 10737418240, avail: 64387809280 },
      { source: '/dev/nvme0n1p2', target: '/boot', fstype: 'xfs', size: 1006632960, used: 300000000, avail: 706632960 },
      { source: '/dev/nvme0n1p1', target: '/boot/efi', fstype: 'vfat', size: 627900416, used: 7340032, avail: 620560384 },
      { source: '/dev/mapper/rhel-home', target: '/home', fstype: 'xfs', size: 1506000000000, used: 6000000000, avail: 1500000000000 },
      { source: '/dev/mapper/data-pgdata', target: '/var/lib/pgsql', fstype: 'xfs', size: 3999000000000, used: 1200000000000, avail: 2799000000000 },
    ]),
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:00:17.0', cls: 'SATA controller', vendor: 'Intel Corporation', device: 'C620 Series Chipset Family SATA Controller [AHCI mode]', driver: 'ahci' },
      { slot: '0000:31:00.0', cls: 'Ethernet controller', vendor: 'Broadcom Inc. and subsidiaries', device: 'BCM57414 NetXtreme-E 10Gb/25Gb RDMA Ethernet Controller', driver: 'bnxt_en' },
      { slot: '0000:31:00.1', cls: 'Ethernet controller', vendor: 'Broadcom Inc. and subsidiaries', device: 'BCM57414 NetXtreme-E 10Gb/25Gb RDMA Ethernet Controller', driver: 'bnxt_en' },
      { slot: '0000:4b:00.0', cls: 'Serial Attached SCSI controller', vendor: 'Broadcom / LSI', device: 'Fusion-MPT 12GSAS/PCIe Secure SAS38xx', driver: 'mpt3sas' },
      { slot: '0000:ca:00.0', cls: 'Non-Volatile memory controller', vendor: 'Intel Corporation', device: 'NVMe Datacenter SSD [3DNAND, Beta Rock Controller]', driver: 'nvme' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }, { family: 'inet6', local: '::1', prefixlen: 128, scope: 'host' }] },
      { ifindex: 2, name: 'eno12399np0', mac: 'b4:96:91:aa:bb:01', oper: 'UP', addrs: [{ family: 'inet', local: '10.20.30.40', prefixlen: 24, scope: 'global' }, { family: 'inet6', local: 'fe80::b696:91ff:feaa:bb01', prefixlen: 64, scope: 'link' }] },
      { ifindex: 3, name: 'eno12409np1', mac: 'b4:96:91:aa:bb:02', oper: 'DOWN', addrs: [] },
      { ifindex: 4, name: 'eno12399np0.200', link: 'eno12399np0', mac: 'b4:96:91:aa:bb:01', oper: 'UP', vlanId: 200, addrs: [{ family: 'inet', local: '10.200.0.5', prefixlen: 24, scope: 'global' }] },
    ]),
    ip_route: routeJson([{ dev: 'eno12399np0', gateway: '10.20.30.1' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['eno12399np0|25000|up|1|bnxt_en|0000:31:00.0', 'eno12409np1||down|0|bnxt_en|0000:31:00.1', 'eno12399np0.200|25000|up|1||']),
    resolv_conf: resolvConf(['10.20.0.10', '10.20.0.11']),
    realm: realmJoined('corp.example.com'),
    adtools: ok('/usr/sbin/realm\n/usr/sbin/sssd\n/etc/sssd\n'),
    services: servicesJson(STANDARD_SERVICES),
    unit_files: unitFiles(STANDARD_UNIT_FILES),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('5.14.0-362.8.1.el9_3.x86_64', ALL_HV),
  },
  privileged: {
    dmidecode_serial: ok('7X9Y2Z3\n'),
    lvs: lvsJson([['home', 'rhel', 1506275581952], ['root', 'rhel', 75161927680], ['swap', 'rhel', 17179869184], ['pgdata', 'data', 3999688114176]]),
    vgs: vgsJson([['data', 4000783007744, 1094893568], ['rhel', 1598613635072, 0]]),
    pvs: pvsJson([['/dev/nvme0n1p3', 'rhel'], ['/dev/sda', 'data']]),
  },
};

// ─── RHEL 8.9: BIOS/MBR, LVM on SATA, run as root ───
// util-linux 2.32 (no PATH/MOUNTPOINTS; JSON values are strings), systemd 239 (no --output=json).

export const RHEL8: LinuxHostFixture = {
  synthetic: true,
  description: 'RHEL 8.9, HPE ProLiant DL380 Gen10, BIOS/MBR, LVM, root',
  uid: 0,
  user: 'root',
  sudo: 'nopasswd',
  sections: {
    uname: uname('4.18.0-513.5.1.el8_9.x86_64'),
    id: id(0, 'root'),
    hostname: ok('rhel8-app02\n'),
    hostname_f: ok('rhel8-app02.corp.example.com\n'),
    os_release: osRelease({ NAME: 'Red Hat Enterprise Linux', VERSION: '8.9 (Ootpa)', ID: 'rhel', VERSION_ID: '8.9', PRETTY_NAME: 'Red Hat Enterprise Linux 8.9 (Ootpa)' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(65_536_000, 40_000_000),
    lscpu: lscpuJsonFlat('Intel(R) Xeon(R) Silver 4214 CPU @ 2.20GHz', 1, 12, 2),
    dmi: dmi('HPE', 'ProLiant DL380 Gen10', 'CZ29470ABC'),
    virt: virtNone(),
    efi: efi('bios'),
    sb_mokutil: ok('EFI variables are not supported on this system\n'),
    sb_efivar: noEfivar(),
    tpm: tpmAbsent(),
    lsblk: lsblkJson(
      [
        {
          name: 'sda', kname: 'sda', type: 'disk', size: '479559942144', model: 'MR416i-a Gen10+ ', serial: 'PXTMP0ARHCK0RS', wwn: '0x600508b1001c7e6d', tran: 'sas', pttype: 'dos', parttype: null, fstype: null, label: null, mountpoint: null, pkname: null, rm: '0',
          children: [
            { name: 'sda1', kname: 'sda1', type: 'part', size: '1073741824', model: null, serial: null, wwn: '0x600508b1001c7e6d', tran: 'sas', pttype: 'dos', parttype: '0x83', fstype: 'xfs', label: null, mountpoint: '/boot', pkname: 'sda', rm: '0' },
            {
              name: 'sda2', kname: 'sda2', type: 'part', size: '478485151744', model: null, serial: null, wwn: '0x600508b1001c7e6d', tran: 'sas', pttype: 'dos', parttype: '0x8e', fstype: 'LVM2_member', label: null, mountpoint: null, pkname: 'sda', rm: '0',
              children: [
                { name: 'rhel-root', kname: 'dm-0', type: 'lvm', size: '470000000000', model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'xfs', label: null, mountpoint: '/', pkname: 'sda2', rm: '0' },
                { name: 'rhel-swap', kname: 'dm-1', type: 'lvm', size: '8485151744', model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'swap', label: null, mountpoint: '[SWAP]', pkname: 'sda2', rm: '0' },
              ],
            },
          ],
        },
      ],
      'lsblk: unknown column: PATH',
    ),
    sysblock: sysblock([['dm-0', '', ''], ['dm-1', '', ''], ['sda', '', ''], ['sda1', 1, 2048], ['sda2', 2, 2099200]]),
    findmnt: findmntJson([
      { source: '/dev/mapper/rhel-root', target: '/', fstype: 'xfs', size: 469000000000, used: 69000000000, avail: 400000000000 },
      { source: '/dev/sda1', target: '/boot', fstype: 'xfs', size: 1063256064, used: 250000000, avail: 813256064 },
    ]),
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:5c:00.0', cls: 'Serial Attached SCSI controller', vendor: 'Adaptec', device: 'Smart Storage PQI 12G SAS/PCIe 3', driver: 'smartpqi' },
      { slot: '0000:02:00.0', cls: 'Ethernet controller', vendor: 'Broadcom Inc. and subsidiaries', device: 'NetXtreme BCM5719 Gigabit Ethernet PCIe', driver: 'tg3' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'eno1', mac: '94:40:c9:11:22:33', oper: 'UP', addrs: [{ family: 'inet', local: '10.20.31.12', prefixlen: 23, scope: 'global', dynamic: true }] },
    ]),
    ip_route: routeJson([{ dev: 'eno1', gateway: '10.20.30.1', protocol: 'dhcp' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['eno1|1000|up|1|tg3|0000:02:00.0']),
    resolv_conf: resolvConf(['10.20.0.10']),
    realm: realmEmpty(),
    adtools: ok('/usr/sbin/realm\n'),
    services: servicesPlain(STANDARD_SERVICES),
    unit_files: unitFiles(STANDARD_UNIT_FILES),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('4.18.0-513.5.1.el8_9.x86_64', ALL_HV),
  },
  privileged: {
    lvs: lvsJson([['root', 'rhel', 470000000000], ['swap', 'rhel', 8485151744]]),
    vgs: vgsJson([['rhel', 478481104896, 0]]),
    pvs: pvsJson([['/dev/sda2', 'rhel']]),
  },
};

// ─── Ubuntu 20.04: BIOS/MBR, single SATA SSD (serial, no WWN), no LVM VGs, sudo user ───
// util-linux 2.34 (MOUNTPOINT only), systemd 245 (no json output), resolvectl present.

export const UBUNTU2004: LinuxHostFixture = {
  synthetic: true,
  description: 'Ubuntu 20.04.6, Supermicro, BIOS/MBR, ext4, sudo user',
  uid: 1000,
  user: 'ubuntu',
  sudo: 'nopasswd',
  sections: {
    uname: uname('5.4.0-170-generic'),
    id: id(1000, 'ubuntu'),
    hostname: ok('u20-web01\n'),
    hostname_f: fail(1, 'hostname: Name or service not known'),
    os_release: osRelease({ NAME: 'Ubuntu', VERSION: '20.04.6 LTS (Focal Fossa)', ID: 'ubuntu', ID_LIKE: 'debian', VERSION_ID: '20.04', PRETTY_NAME: 'Ubuntu 20.04.6 LTS' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(16_318_000, 12_000_000),
    lscpu: lscpuJsonFlat('Intel(R) Xeon(R) E-2234 CPU @ 3.60GHz', 1, 4, 2),
    dmi: dmi('Supermicro', 'Super Server', 'denied'),
    virt: virtNone(),
    efi: efi('bios'),
    sb_mokutil: missing('mokutil'),
    sb_efivar: noEfivar(),
    tpm: ok('noclass\n'),
    lsblk: lsblkJson(
      [
        {
          name: 'sda', kname: 'sda', type: 'disk', size: 500107862016, model: 'Samsung SSD 860', serial: 'S3Z9NB0K123456X', wwn: null, tran: 'sata', pttype: 'dos', parttype: null, fstype: null, label: null, mountpoint: null, pkname: null, rm: false,
          children: [{ name: 'sda1', kname: 'sda1', type: 'part', size: 500106813440, model: null, serial: null, wwn: null, tran: 'sata', pttype: 'dos', parttype: '0x83', fstype: 'ext4', label: 'cloudimg-rootfs', mountpoint: '/', pkname: 'sda', rm: false }],
        },
        { name: 'sr0', kname: 'sr0', type: 'rom', size: 1073741312, model: 'DVD-ROM', serial: null, wwn: null, tran: 'sata', pttype: null, parttype: null, fstype: null, label: null, mountpoint: null, pkname: null, rm: true },
      ],
      'lsblk: unknown column: MOUNTPOINTS',
    ),
    sysblock: sysblock([['sda', '', ''], ['sda1', 1, 2048], ['sr0', '', '']]),
    findmnt: findmntJson([{ source: '/dev/sda1', target: '/', fstype: 'ext4', size: 491000000000, used: 41000000000, avail: 425000000000 }]),
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:00:17.0', cls: 'SATA controller', vendor: 'Intel Corporation', device: 'Cannon Lake PCH SATA AHCI Controller', driver: 'ahci' },
      { slot: '0000:03:00.0', cls: 'Ethernet controller', vendor: 'Intel Corporation', device: 'I210 Gigabit Network Connection', driver: 'igb' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'enp3s0', mac: 'ac:1f:6b:01:02:03', oper: 'UP', addrs: [{ family: 'inet', local: '192.168.10.21', prefixlen: 24, scope: 'global', dynamic: true }] },
    ]),
    ip_route: routeJson([{ dev: 'enp3s0', gateway: '192.168.10.1', protocol: 'dhcp' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['enp3s0|1000|up|1|igb|0000:03:00.0']),
    resolvectl: ok('Global:\nLink 2 (enp3s0): 192.168.10.1\n'),
    resolv_conf: resolvConf(['127.0.0.53'], 'lan'),
    adtools: adtoolsNone(),
    services: servicesPlain([
      { unit: 'ssh.service', active: 'active', sub: 'running', description: 'OpenBSD Secure Shell server' },
      { unit: 'nginx.service', active: 'active', sub: 'running', description: 'A high performance web server and a reverse proxy server' },
      { unit: 'ufw.service', active: 'active', sub: 'exited', description: 'Uncomplicated firewall' },
    ]),
    unit_files: unitFiles([['ssh.service', 'enabled'], ['nginx.service', 'enabled'], ['ufw.service', 'enabled']]),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('5.4.0-170-generic', ALL_HV, [], '.ko'),
  },
  privileged: {
    // Supermicro boards often ship an unprogrammed serial: a placeholder, reported as null.
    dmidecode_serial: ok('0123456789\n'),
    lvs: lvsJson([]),
    vgs: vgsJson([]),
    pvs: pvsJson([]),
  },
};

// ─── Ubuntu 22.04: UEFI (Secure Boot off), NVMe + LVM, TPM 2.0 without tpm_version_major ───
// util-linux 2.37, systemd 249 (json), mokutil not installed (efivars fallback), resolvectl per link.

function ubuntu2204Sections(): LinuxHostFixture['sections'] {
  return {
    uname: uname('5.15.0-91-generic'),
    hostname: ok('u22-files01\n'),
    hostname_f: ok('u22-files01.branch.example.net\n'),
    os_release: osRelease({ NAME: 'Ubuntu', VERSION: '22.04.3 LTS (Jammy Jellyfish)', ID: 'ubuntu', ID_LIKE: 'debian', VERSION_ID: '22.04', PRETTY_NAME: 'Ubuntu 22.04.3 LTS' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(32_617_000, 20_000_000),
    lscpu: lscpuJsonFlat('Intel(R) Xeon(R) E-2314 CPU @ 2.80GHz', 1, 4, 1),
    dmi: dmi('HPE', 'ProLiant DL20 Gen10 Plus', 'denied'),
    virt: virtNone(),
    efi: efi('uefi'),
    sb_mokutil: missing('mokutil'),
    sb_efivar: sbEfivar(false),
    tpm: ok('present\ntpmrm\n'),
    lsblk: lsblkJson([
      {
        name: 'nvme0n1', kname: 'nvme0n1', path: '/dev/nvme0n1', type: 'disk', size: 960197124096, model: 'MZ1L2960HCJR-00A07', serial: 'S665NE0T700123', wwn: 'eui.36344830527001230025384500000001',
        tran: 'nvme', pttype: 'gpt', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'nvme0n1p1', kname: 'nvme0n1p1', path: '/dev/nvme0n1p1', type: 'part', size: 1127219200, model: null, serial: null, wwn: 'eui.36344830527001230025384500000001', tran: 'nvme', pttype: 'gpt', parttype: ESP, fstype: 'vfat', label: null, mountpoints: ['/boot/efi'], pkname: 'nvme0n1', rm: false },
          { name: 'nvme0n1p2', kname: 'nvme0n1p2', path: '/dev/nvme0n1p2', type: 'part', size: 2147483648, model: null, serial: null, wwn: 'eui.36344830527001230025384500000001', tran: 'nvme', pttype: 'gpt', parttype: LINUX_FS, fstype: 'ext4', label: null, mountpoints: ['/boot'], pkname: 'nvme0n1', rm: false },
          {
            name: 'nvme0n1p3', kname: 'nvme0n1p3', path: '/dev/nvme0n1p3', type: 'part', size: 956920422400, model: null, serial: null, wwn: 'eui.36344830527001230025384500000001', tran: 'nvme', pttype: 'gpt', parttype: LINUX_FS, fstype: 'LVM2_member', label: null, mountpoints: [null], pkname: 'nvme0n1', rm: false,
            children: [{ name: 'ubuntu--vg-ubuntu--lv', kname: 'dm-0', path: '/dev/mapper/ubuntu--vg-ubuntu--lv', type: 'lvm', size: 107374182400, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'ext4', label: null, mountpoints: ['/'], pkname: 'nvme0n1p3', rm: false }],
          },
        ],
      },
    ]),
    sysblock: sysblock([['dm-0', '', ''], ['nvme0n1', '', ''], ['nvme0n1p1', 1, 2048], ['nvme0n1p2', 2, 2203648], ['nvme0n1p3', 3, 6397952]]),
    findmnt: findmntJson([
      { source: '/dev/mapper/ubuntu--vg-ubuntu--lv', target: '/', fstype: 'ext4', size: 105089261568, used: 20000000000, avail: 79717568512 },
      { source: '/dev/nvme0n1p2', target: '/boot', fstype: 'ext4', size: 2040373248, used: 260000000, avail: 1660000000 },
      { source: '/dev/nvme0n1p1', target: '/boot/efi', fstype: 'vfat', size: 1124999168, used: 6400000, avail: 1118599168 },
    ]),
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:01:00.0', cls: 'Non-Volatile memory controller', vendor: 'Samsung Electronics Co Ltd', device: 'NVMe SSD Controller PM9A1/PM9A3/980PRO', driver: 'nvme' },
      { slot: '0000:02:00.0', cls: 'Ethernet controller', vendor: 'Broadcom Inc. and subsidiaries', device: 'NetXtreme BCM5720 Gigabit Ethernet PCIe', driver: 'tg3' },
      { slot: '0000:02:00.1', cls: 'Ethernet controller', vendor: 'Broadcom Inc. and subsidiaries', device: 'NetXtreme BCM5720 Gigabit Ethernet PCIe', driver: 'tg3' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'eno1', mac: '5c:ba:2c:0a:0b:0c', oper: 'UP', addrs: [{ family: 'inet', local: '172.16.5.20', prefixlen: 24, scope: 'global', dynamic: true }, { family: 'inet6', local: '2001:db8:5::20', prefixlen: 64, scope: 'global', dynamic: true }] },
      { ifindex: 3, name: 'eno2', mac: '5c:ba:2c:0a:0b:0d', oper: 'DOWN', addrs: [] },
    ]),
    ip_route: routeJson([{ dev: 'eno1', gateway: '172.16.5.1', protocol: 'dhcp' }]),
    ip_route6: routeJson([{ dev: 'eno1', gateway: 'fe80::1', protocol: 'ra' }]),
    netsys: netsys(['eno1|1000|up|1|tg3|0000:02:00.0', 'eno2||down|0|tg3|0000:02:00.1']),
    resolvectl: ok('Global:\nLink 2 (eno1): 172.16.5.2 172.16.5.3\nLink 3 (eno2):\n'),
    resolv_conf: resolvConf(['127.0.0.53'], 'branch.example.net'),
    adtools: adtoolsNone(),
    services: servicesJson([
      { unit: 'ssh.service', active: 'active', sub: 'running', description: 'OpenBSD Secure Shell server' },
      { unit: 'smbd.service', active: 'active', sub: 'running', description: 'Samba SMB Daemon' },
      { unit: 'multipathd.service', active: 'active', sub: 'running', description: 'Device-Mapper Multipath Device Controller' },
    ]),
    unit_files: unitFiles([['ssh.service', 'enabled'], ['smbd.service', 'enabled'], ['multipathd.service', 'enabled']]),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('5.15.0-91-generic', ALL_HV, [], '.ko'),
  };
}

const UBUNTU2204_PRIV: LinuxHostFixture['privileged'] = {
  dmidecode_serial: ok('CZJ2340XYZ\n'),
  lvs: lvsJson([['ubuntu-lv', 'ubuntu-vg', 107374182400]]),
  vgs: vgsJson([['ubuntu-vg', 956916228096, 849542045696]]),
  pvs: pvsJson([['/dev/nvme0n1p3', 'ubuntu-vg']]),
};

export const UBUNTU2204: LinuxHostFixture = {
  synthetic: true,
  description: 'Ubuntu 22.04.3, HPE DL20 Gen10 Plus, UEFI (SB off), NVMe + LVM, sudo user',
  uid: 1000,
  user: 'ops',
  sudo: 'nopasswd',
  sections: { ...ubuntu2204Sections(), id: id(1000, 'ops') },
  privileged: UBUNTU2204_PRIV,
};

/** Same machine, unprivileged account and no sudo configured for it: the gaps case. */
export const UBUNTU2204_NOSUDO: LinuxHostFixture = {
  synthetic: true,
  description: 'Ubuntu 22.04.3, unprivileged account, no sudo rights',
  uid: 1002,
  user: 'auditor',
  sudo: 'password-required',
  sections: { ...ubuntu2204Sections(), id: id(1002, 'auditor') },
  privileged: UBUNTU2204_PRIV,
};

// ─── Ubuntu 24.04: UEFI + Secure Boot, LUKS2 → LVM → ext4 root, TPM 2.0 ───
// util-linux 2.39, systemd 255.

export const UBUNTU2404: LinuxHostFixture = {
  synthetic: true,
  description: 'Ubuntu 24.04.1, Lenovo ThinkSystem SR630 V3, UEFI+SB, LUKS+LVM, sudo user',
  uid: 1000,
  user: 'admin',
  sudo: 'nopasswd',
  sections: {
    uname: uname('6.8.0-45-generic'),
    id: id(1000, 'admin'),
    hostname: ok('u24-sec01\n'),
    hostname_f: ok('u24-sec01\n'),
    os_release: osRelease({ NAME: 'Ubuntu', VERSION: '24.04.1 LTS (Noble Numbat)', ID: 'ubuntu', ID_LIKE: 'debian', VERSION_ID: '24.04', PRETTY_NAME: 'Ubuntu 24.04.1 LTS' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(131_000_000, 100_000_000),
    lscpu: lscpuJsonNested('INTEL(R) XEON(R) GOLD 6526Y', 1, 16, 2),
    dmi: dmi('Lenovo', 'ThinkSystem SR630 V3', 'denied'),
    virt: virtNone(),
    efi: efi('uefi'),
    sb_mokutil: mokutil(true),
    sb_efivar: sbEfivar(true),
    tpm: tpm2(),
    lsblk: lsblkJson([
      {
        name: 'nvme0n1', kname: 'nvme0n1', path: '/dev/nvme0n1', type: 'disk', size: 960197124096, model: 'SAMSUNG MZQL2960HCJR-00A07', serial: 'S64FNE0R601234', wwn: 'eui.3634463052601234002538ee00000001',
        tran: 'nvme', pttype: 'gpt', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'nvme0n1p1', kname: 'nvme0n1p1', path: '/dev/nvme0n1p1', type: 'part', size: 1127219200, model: null, serial: null, wwn: 'eui.3634463052601234002538ee00000001', tran: 'nvme', pttype: 'gpt', parttype: ESP, fstype: 'vfat', label: null, mountpoints: ['/boot/efi'], pkname: 'nvme0n1', rm: false },
          { name: 'nvme0n1p2', kname: 'nvme0n1p2', path: '/dev/nvme0n1p2', type: 'part', size: 2147483648, model: null, serial: null, wwn: 'eui.3634463052601234002538ee00000001', tran: 'nvme', pttype: 'gpt', parttype: LINUX_FS, fstype: 'ext4', label: null, mountpoints: ['/boot'], pkname: 'nvme0n1', rm: false },
          {
            name: 'nvme0n1p3', kname: 'nvme0n1p3', path: '/dev/nvme0n1p3', type: 'part', size: 956920422400, model: null, serial: null, wwn: 'eui.3634463052601234002538ee00000001', tran: 'nvme', pttype: 'gpt', parttype: LINUX_FS, fstype: 'crypto_LUKS', label: null, mountpoints: [null], pkname: 'nvme0n1', rm: false,
            children: [
              {
                name: 'dm_crypt-0', kname: 'dm-0', path: '/dev/mapper/dm_crypt-0', type: 'crypt', size: 956903645184, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'LVM2_member', label: null, mountpoints: [null], pkname: 'nvme0n1p3', rm: false,
                children: [{ name: 'ubuntu--vg-ubuntu--lv', kname: 'dm-1', path: '/dev/mapper/ubuntu--vg-ubuntu--lv', type: 'lvm', size: 956899450880, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'ext4', label: null, mountpoints: ['/'], pkname: 'dm-0', rm: false }],
              },
            ],
          },
        ],
      },
    ]),
    sysblock: sysblock([['dm-0', '', ''], ['dm-1', '', ''], ['nvme0n1', '', ''], ['nvme0n1p1', 1, 2048], ['nvme0n1p2', 2, 2203648], ['nvme0n1p3', 3, 6397952]]),
    findmnt: findmntJson([
      { source: '/dev/mapper/ubuntu--vg-ubuntu--lv', target: '/', fstype: 'ext4', size: 940000000000, used: 140000000000, avail: 752000000000 },
      { source: '/dev/nvme0n1p2', target: '/boot', fstype: 'ext4', size: 2040373248, used: 190000000, avail: 1730000000 },
      { source: '/dev/nvme0n1p1', target: '/boot/efi', fstype: 'vfat', size: 1124999168, used: 6400000, avail: 1118599168 },
    ]),
    mdstat: mdstatNone(),
    lspci: lspci([{ slot: '0000:c3:00.0', cls: 'Non-Volatile memory controller', vendor: 'Samsung Electronics Co Ltd', device: 'NVMe SSD Controller PM9A1/PM9A3/980PRO', driver: 'nvme' }]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'ens1f0np0', mac: '10:70:fd:12:34:56', oper: 'UP', addrs: [{ family: 'inet', local: '10.50.0.15', prefixlen: 24, scope: 'global' }] },
    ]),
    ip_route: routeJson([{ dev: 'ens1f0np0', gateway: '10.50.0.1' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['ens1f0np0|25000|up|1|mlx5_core|0000:31:00.0']),
    resolvectl: ok('Global:\nLink 2 (ens1f0np0): 10.50.0.2\n'),
    resolv_conf: resolvConf(['127.0.0.53']),
    adtools: adtoolsNone(),
    services: servicesJson([{ unit: 'ssh.service', active: 'active', sub: 'running', description: 'OpenBSD Secure Shell server' }]),
    unit_files: unitFiles([['ssh.service', 'enabled']]),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('6.8.0-45-generic', ALL_HV, [], '.ko.zst'),
  },
  privileged: {
    dmidecode_serial: ok('J1009ABC\n'),
    lvs: lvsJson([['ubuntu-lv', 'ubuntu-vg', 956899450880]]),
    vgs: vgsJson([['ubuntu-vg', 956899450880, 0]]),
    pvs: pvsJson([['/dev/mapper/dm_crypt-0', 'ubuntu-vg']]),
  },
};

// ─── Debian 12: mdadm RAID1 (root + swap) on two SATA disks, GPT + BIOS boot partitions, root ───

const debDisk = (k: string, serial: string, wwn: string) => ({
  name: k, kname: k, path: `/dev/${k}`, type: 'disk', size: 2000398934016, model: 'WDC WD2003FZEX-00SRLA0', serial, wwn, tran: 'sata', pttype: 'gpt', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
  children: [
    { name: `${k}1`, kname: `${k}1`, path: `/dev/${k}1`, type: 'part', size: 1048576, model: null, serial: null, wwn, tran: 'sata', pttype: 'gpt', parttype: BIOS_BOOT, fstype: null, label: null, mountpoints: [null], pkname: k, rm: false },
    {
      name: `${k}2`, kname: `${k}2`, path: `/dev/${k}2`, type: 'part', size: 1983000000000, model: null, serial: null, wwn, tran: 'sata', pttype: 'gpt', parttype: LINUX_RAID, fstype: 'linux_raid_member', label: 'deb12:0', mountpoints: [null], pkname: k, rm: false,
      children: [{ name: 'md0', kname: 'md0', path: '/dev/md0', type: 'raid1', size: 1982864539648, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'ext4', label: null, mountpoints: ['/'], pkname: `${k}2`, rm: false }],
    },
    {
      name: `${k}3`, kname: `${k}3`, path: `/dev/${k}3`, type: 'part', size: 17000000000, model: null, serial: null, wwn, tran: 'sata', pttype: 'gpt', parttype: LINUX_RAID, fstype: 'linux_raid_member', label: 'deb12:1', mountpoints: [null], pkname: k, rm: false,
      children: [{ name: 'md1', kname: 'md1', path: '/dev/md1', type: 'raid1', size: 16996696064, model: null, serial: null, wwn: null, tran: null, pttype: null, parttype: null, fstype: 'swap', label: null, mountpoints: ['[SWAP]'], pkname: `${k}3`, rm: false }],
    },
  ],
});

const mdadmDetail = (dev: string, size: string, members: string[]) =>
  ok(
    `${dev}:\n           Version : 1.2\n     Creation Time : Mon Jan  8 10:00:00 2024\n        Raid Level : raid1\n        Array Size : ${size}\n` +
      `      Raid Devices : 2\n     Total Devices : 2\n       Persistence : Superblock is persistent\n\n             State : clean \n` +
      `    Active Devices : 2\n   Working Devices : 2\n    Failed Devices : 0\n\n    Number   Major   Minor   RaidDevice State\n` +
      members.map((m, i) => `       ${i}       8       ${i * 16 + 2}        ${i}      active sync   ${m}`).join('\n') + '\n',
  );

export const DEBIAN12: LinuxHostFixture = {
  synthetic: true,
  description: 'Debian 12.5, Fujitsu PRIMERGY RX2530 M5, BIOS, GPT, mdadm RAID1, root',
  uid: 0,
  user: 'root',
  sudo: 'not-installed',
  sections: {
    uname: uname('6.1.0-18-amd64'),
    id: id(0, 'root'),
    hostname: ok('deb12-mail\n'),
    hostname_f: ok('deb12-mail.example.org\n'),
    os_release: osRelease({ PRETTY_NAME: 'Debian GNU/Linux 12 (bookworm)', NAME: 'Debian GNU/Linux', VERSION_ID: '12', VERSION: '12 (bookworm)', ID: 'debian' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(32_768_000, 25_000_000),
    lscpu: lscpuJsonNested('Intel(R) Xeon(R) Silver 4208 CPU @ 2.10GHz', 1, 8, 2),
    dmi: dmi('FUJITSU', 'PRIMERGY RX2530 M5', 'YM5A012345'),
    virt: virtNone(),
    efi: efi('bios'),
    sb_mokutil: missing('mokutil'),
    sb_efivar: noEfivar(),
    tpm: tpmAbsent(),
    lsblk: lsblkJson([debDisk('sda', 'WD-WMC5C0D12345', '0x50014ee2b1a2c3d4'), debDisk('sdb', 'WD-WMC5C0D67890', '0x50014ee2b1a2c3e5')]),
    sysblock: sysblock([['md0', '', ''], ['md1', '', ''], ['sda', '', ''], ['sda1', 1, 2048], ['sda2', 2, 4096], ['sda3', 3, 3872953344], ['sdb', '', ''], ['sdb1', 1, 2048], ['sdb2', 2, 4096], ['sdb3', 3, 3872953344]]),
    findmnt: findmntJson([{ source: '/dev/md0', target: '/', fstype: 'ext4', size: 1951000000000, used: 451000000000, avail: 1400000000000 }]),
    mdstat: ok(
      'Personalities : [raid1] [linear] [multipath] [raid0] [raid6] [raid5] [raid4] [raid10] \n' +
        'md1 : active raid1 sdb3[1] sda3[0]\n      16598336 blocks super 1.2 [2/2] [UU]\n      \n' +
        'md0 : active raid1 sdb2[1] sda2[0]\n      1936391152 blocks super 1.2 [2/2] [UU]\n      bitmap: 3/15 pages [12KB], 65536KB chunk\n\n' +
        'unused devices: <none>\n',
    ),
    lspci: lspci([
      { slot: '0000:00:17.0', cls: 'SATA controller', vendor: 'Intel Corporation', device: 'C620 Series Chipset Family SATA Controller [AHCI mode]', driver: 'ahci' },
      { slot: '0000:3d:00.0', cls: 'Ethernet controller', vendor: 'Intel Corporation', device: 'Ethernet Connection X722 for 1GbE', driver: 'i40e' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'eno1', mac: '4c:52:62:aa:00:01', oper: 'UP', addrs: [{ family: 'inet', local: '203.0.113.25', prefixlen: 27, scope: 'global' }] },
    ]),
    ip_route: routeJson([{ dev: 'eno1', gateway: '203.0.113.1' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['eno1|1000|up|1|i40e|0000:3d:00.0']),
    resolv_conf: resolvConf(['203.0.113.2', '203.0.113.3'], 'example.org'),
    adtools: adtoolsNone(),
    services: servicesJson([
      { unit: 'postfix.service', active: 'active', sub: 'exited', description: 'Postfix Mail Transport Agent' },
      { unit: 'dovecot.service', active: 'active', sub: 'running', description: 'Dovecot IMAP/POP3 email server' },
      { unit: 'mdmonitor.service', active: 'active', sub: 'running', description: 'MD array monitor' },
    ]),
    unit_files: unitFiles([['postfix.service', 'enabled'], ['dovecot.service', 'enabled'], ['mdmonitor.service', 'static']]),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('6.1.0-18-amd64', ALL_HV, [], '.ko'),
  },
  privileged: {
    lvs: lvsJson([]),
    vgs: vgsJson([]),
    pvs: pvsJson([]),
    mdadm_0: mdadmDetail('/dev/md1', '16598336 (15.83 GiB 17.00 GB)', ['/dev/sda3', '/dev/sdb3']),
    mdadm_1: mdadmDetail('/dev/md0', '1936391152 (1846.69 GiB 1982.86 GB)', ['/dev/sda2', '/dev/sdb2']),
  },
};

// ─── SLES 15 SP5: UEFI + SB, btrfs root with subvolumes on a MegaRAID virtual drive, hv_vmbus built in ───

export const SLES15: LinuxHostFixture = {
  synthetic: true,
  description: 'SLES 15 SP5, Dell PowerEdge R750, UEFI+SB, btrfs subvolumes on PERC virtual disk, root',
  uid: 0,
  user: 'root',
  sudo: 'nopasswd',
  sections: {
    uname: uname('5.14.21-150500.55.39-default'),
    id: id(0, 'root'),
    hostname: ok('sles15-sap01\n'),
    hostname_f: ok('sles15-sap01.sap.example.com\n'),
    os_release: osRelease({ NAME: 'SLES', VERSION: '15-SP5', VERSION_ID: '15.5', PRETTY_NAME: 'SUSE Linux Enterprise Server 15 SP5', ID: 'sles', ID_LIKE: 'suse' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(527_000_000, 400_000_000),
    lscpu: lscpuJsonFlat('Intel(R) Xeon(R) Platinum 8380 CPU @ 2.30GHz', 2, 40, 2),
    dmi: dmi('Dell Inc.', 'PowerEdge R750', 'H7K2M33'),
    virt: virtNone(),
    efi: efi('uefi'),
    sb_mokutil: mokutil(true),
    sb_efivar: sbEfivar(true),
    tpm: tpm2(),
    lsblk: lsblkJson([
      {
        name: 'sda', kname: 'sda', path: '/dev/sda', type: 'disk', size: 959656755200, model: 'PERC H755 Front', serial: null, wwn: '0x6f4ee080512a3b002c9d0e1f2a3b4c5d',
        tran: null, pttype: 'gpt', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'sda1', kname: 'sda1', path: '/dev/sda1', type: 'part', size: 536870912, model: null, serial: null, wwn: '0x6f4ee080512a3b002c9d0e1f2a3b4c5d', tran: null, pttype: 'gpt', parttype: ESP, fstype: 'vfat', label: null, mountpoints: ['/boot/efi'], pkname: 'sda', rm: false },
          {
            name: 'sda2', kname: 'sda2', path: '/dev/sda2', type: 'part', size: 925000000000, model: null, serial: null, wwn: '0x6f4ee080512a3b002c9d0e1f2a3b4c5d', tran: null, pttype: 'gpt', parttype: LINUX_FS, fstype: 'btrfs', label: null,
            mountpoints: ['/var', '/usr/local', '/tmp', '/srv', '/root', '/opt', '/home', '/boot/grub2/x86_64-efi', '/.snapshots', '/'], pkname: 'sda', rm: false,
          },
          { name: 'sda3', kname: 'sda3', path: '/dev/sda3', type: 'part', size: 34118892544, model: null, serial: null, wwn: '0x6f4ee080512a3b002c9d0e1f2a3b4c5d', tran: null, pttype: 'gpt', parttype: '0657fd6d-a4ab-43c4-84e5-0933c84b4f4f', fstype: 'swap', label: null, mountpoints: ['[SWAP]'], pkname: 'sda', rm: false },
        ],
      },
    ]),
    sysblock: sysblock([['sda', '', ''], ['sda1', 1, 2048], ['sda2', 2, 1050624], ['sda3', 3, 1807687680]]),
    findmnt: findmntJson([
      { source: '/dev/sda2[/@/.snapshots/1/snapshot]', target: '/', fstype: 'btrfs', size: 925000000000, used: 125000000000, avail: 798000000000 },
      { source: '/dev/sda2[/@/.snapshots]', target: '/.snapshots', fstype: 'btrfs', size: 925000000000, used: 125000000000, avail: 798000000000 },
      { source: '/dev/sda2[/@/home]', target: '/home', fstype: 'btrfs', size: 925000000000, used: 125000000000, avail: 798000000000 },
      { source: '/dev/sda1', target: '/boot/efi', fstype: 'vfat', size: 535805952, used: 5300000, avail: 530505952 },
    ]),
    mdstat: fail(1, 'cat: /proc/mdstat: No such file or directory'),
    lspci: lspci([
      { slot: '0000:4a:00.0', cls: 'RAID bus controller', vendor: 'Broadcom / LSI', device: 'MegaRAID 12GSAS/PCIe Secure SAS39xx', driver: 'megaraid_sas' },
      { slot: '0000:98:00.0', cls: 'Ethernet controller', vendor: 'Intel Corporation', device: 'Ethernet Controller E810-XXV for SFP', driver: 'ice' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'eth0', mac: '40:a6:b7:00:11:22', oper: 'UP', addrs: [{ family: 'inet', local: '10.60.1.10', prefixlen: 24, scope: 'global' }] },
    ]),
    ip_route: routeJson([{ dev: 'eth0', gateway: '10.60.1.1' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['eth0|25000|up|1|ice|0000:98:00.0']),
    resolv_conf: resolvConf(['10.60.0.53'], 'sap.example.com'),
    adtools: adtoolsNone(),
    services: servicesJson([{ unit: 'sshd.service', active: 'active', sub: 'running', description: 'OpenSSH Daemon' }, { unit: 'sapinit.service', active: 'active', sub: 'exited', description: 'SAP Startup' }]),
    unit_files: unitFiles([['sshd.service', 'enabled'], ['sapinit.service', 'enabled']]),
    hv_loaded: hvLoaded(['hv_utils']),
    hv_available: hvAvailable('5.14.21-150500.55.39-default', ['hv_storvsc', 'hv_netvsc', 'hv_utils', 'hyperv_keyboard', 'hid_hyperv'], ['hv_vmbus']),
  },
  privileged: {
    lvs: missing('lvs'),
    vgs: missing('vgs'),
    pvs: missing('pvs'),
  },
};

// ─── KVM guest registered as a "physical" server: Rocky 9, virtio disk without serial/WWN ───

export const KVM_ROCKY9: LinuxHostFixture = {
  synthetic: true,
  description: 'Rocky Linux 9.3 KVM guest, virtio-blk without serial, BIOS, root',
  uid: 0,
  user: 'root',
  sudo: 'nopasswd',
  sections: {
    uname: uname('5.14.0-362.13.1.el9_3.x86_64'),
    id: id(0, 'root'),
    hostname: ok('rocky-vm7\n'),
    hostname_f: ok('localhost\n'),
    os_release: osRelease({ NAME: 'Rocky Linux', VERSION: '9.3 (Blue Onyx)', ID: 'rocky', ID_LIKE: 'rhel centos fedora', VERSION_ID: '9.3', PRETTY_NAME: 'Rocky Linux 9.3 (Blue Onyx)' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(3_861_000, 3_000_000),
    lscpu: lscpuJsonNested('Intel Xeon Processor (Icelake)', 2, 1, 1, 'KVM'),
    dmi: dmi('QEMU', 'Standard PC (Q35 + ICH9, 2009)', ''),
    virt: virt('kvm'),
    efi: efi('bios'),
    sb_mokutil: missing('mokutil'),
    sb_efivar: noEfivar(),
    tpm: tpmAbsent(),
    lsblk: lsblkJson([
      {
        name: 'vda', kname: 'vda', path: '/dev/vda', type: 'disk', size: 21474836480, model: null, serial: null, wwn: null, tran: null, pttype: 'dos', parttype: null, fstype: null, label: null, mountpoints: [null], pkname: null, rm: false,
        children: [
          { name: 'vda1', kname: 'vda1', path: '/dev/vda1', type: 'part', size: 1073741824, model: null, serial: null, wwn: null, tran: null, pttype: 'dos', parttype: '0x83', fstype: 'xfs', label: null, mountpoints: ['/boot'], pkname: 'vda', rm: false },
          { name: 'vda2', kname: 'vda2', path: '/dev/vda2', type: 'part', size: 20400046080, model: null, serial: null, wwn: null, tran: null, pttype: 'dos', parttype: '0x83', fstype: 'xfs', label: null, mountpoints: ['/'], pkname: 'vda', rm: false },
        ],
      },
    ]),
    sysblock: sysblock([['vda', '', ''], ['vda1', 1, 2048], ['vda2', 2, 2099200]]),
    findmnt: findmntJson([
      { source: '/dev/vda2', target: '/', fstype: 'xfs', size: 20389560320, used: 2389560320, avail: 18000000000 },
      { source: '/dev/vda1', target: '/boot', fstype: 'xfs', size: 1063256064, used: 200000000, avail: 863256064 },
    ]),
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:04:00.0', cls: 'SCSI storage controller', vendor: 'Red Hat, Inc.', device: 'Virtio 1.0 block device', driver: 'virtio-pci' },
      { slot: '0000:01:00.0', cls: 'Ethernet controller', vendor: 'Red Hat, Inc.', device: 'Virtio 1.0 network device', driver: 'virtio-pci' },
    ]),
    ip_addr: ipAddrJson([
      { ifindex: 1, name: 'lo', mac: '00:00:00:00:00:00', oper: 'UNKNOWN', loopback: true, addrs: [{ family: 'inet', local: '127.0.0.1', prefixlen: 8, scope: 'host' }] },
      { ifindex: 2, name: 'enp1s0', mac: '52:54:00:ab:cd:ef', oper: 'UP', addrs: [{ family: 'inet', local: '192.168.122.50', prefixlen: 24, scope: 'global', dynamic: true }] },
    ]),
    ip_route: routeJson([{ dev: 'enp1s0', gateway: '192.168.122.1', protocol: 'dhcp' }]),
    ip_route6: emptyJsonList(),
    netsys: netsys(['enp1s0|-1|up|1|virtio_net|virtio0']),
    resolv_conf: resolvConf(['192.168.122.1'], 'local'),
    adtools: adtoolsNone(),
    services: servicesJson([{ unit: 'sshd.service', active: 'active', sub: 'running', description: 'OpenSSH server daemon' }, { unit: 'qemu-guest-agent.service', active: 'active', sub: 'running', description: 'QEMU Guest Agent' }]),
    unit_files: unitFiles([['sshd.service', 'enabled'], ['qemu-guest-agent.service', 'enabled']]),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('5.14.0-362.13.1.el9_3.x86_64', ALL_HV),
  },
  privileged: {
    lvs: lvsJson([]),
    vgs: vgsJson([]),
    pvs: pvsJson([]),
  },
};

// ─── CentOS 7: old tooling. lsblk 2.23 (no -J, no SERIAL/PTTYPE), iproute 3.10 (no -j), findmnt without -J ───

export const CENTOS7_OLD_TOOLS: LinuxHostFixture = {
  synthetic: true,
  description: 'CentOS 7.9 with old util-linux/iproute2 (plain-text fallbacks), BIOS, root',
  uid: 0,
  user: 'root',
  sudo: 'nopasswd',
  sections: {
    uname: uname('3.10.0-1160.105.1.el7.x86_64'),
    id: id(0, 'root'),
    hostname: ok('c7-legacy\n'),
    hostname_f: ok('c7-legacy.corp.example.com\n'),
    os_release: osRelease({ NAME: 'CentOS Linux', VERSION: '7 (Core)', ID: 'centos', ID_LIKE: 'rhel fedora', VERSION_ID: '7', PRETTY_NAME: 'CentOS Linux 7 (Core)' }),
    util: util(BOOT_EPOCH, NOW_EPOCH),
    meminfo: meminfo(8_009_000, 6_000_000),
    lscpu: lscpuPlain('Intel(R) Xeon(R) CPU E5-2620 v3 @ 2.40GHz', 2, 6, 2),
    dmi: dmi('IBM', 'System x3550 M5: -[5463AC1]-', 'KD12345'),
    virt: virtNone(),
    efi: efi('bios'),
    sb_mokutil: missing('mokutil'),
    sb_efivar: noEfivar(),
    tpm: ok('noclass\n'),
    lsblk: {
      rc: 0,
      stderr: "lsblk: invalid option -- 'J'\nlsblk: invalid option -- 'J'\nlsblk: unknown column: PTTYPE",
      stdout:
        'NAME="sda" KNAME="sda" TYPE="disk" SIZE="299439751168" MODEL="ServeRAID M5210 " FSTYPE="" LABEL="" MOUNTPOINT="" PKNAME="" RM="0"\n' +
        'NAME="sda1" KNAME="sda1" TYPE="part" SIZE="1073741824" MODEL="" FSTYPE="xfs" LABEL="" MOUNTPOINT="/boot" PKNAME="sda" RM="0"\n' +
        'NAME="sda2" KNAME="sda2" TYPE="part" SIZE="298365009920" MODEL="" FSTYPE="LVM2_member" LABEL="" MOUNTPOINT="" PKNAME="sda" RM="0"\n' +
        'NAME="centos-root" KNAME="dm-0" TYPE="lvm" SIZE="53687091200" MODEL="" FSTYPE="xfs" LABEL="" MOUNTPOINT="/" PKNAME="sda2" RM="0"\n' +
        'NAME="centos-swap" KNAME="dm-1" TYPE="lvm" SIZE="8455716864" MODEL="" FSTYPE="swap" LABEL="" MOUNTPOINT="[SWAP]" PKNAME="sda2" RM="0"\n' +
        'NAME="centos-home" KNAME="dm-2" TYPE="lvm" SIZE="236222201856" MODEL="" FSTYPE="xfs" LABEL="" MOUNTPOINT="/home" PKNAME="sda2" RM="0"\n',
    },
    sysblock: sysblock([['dm-0', '', ''], ['dm-1', '', ''], ['dm-2', '', ''], ['sda', '', ''], ['sda1', 1, 2048], ['sda2', 2, 2099200]]),
    findmnt: {
      rc: 0,
      stderr: "findmnt: invalid option -- 'J'",
      stdout:
        'Filesystem              Type     1-blocks        Used    Available Capacity Mounted on\n' +
        'devtmpfs                devtmpfs 4089446400           0   4089446400       0% /dev\n' +
        '/dev/mapper/centos-root xfs     53660876800 13660876800  40000000000      26% /\n' +
        '/dev/sda1               xfs      1063256064   250000000    813256064      24% /boot\n' +
        '/dev/mapper/centos-home xfs    236100000000 36100000000 200000000000      16% /home\n',
    },
    mdstat: mdstatNone(),
    lspci: lspci([
      { slot: '0000:0b:00.0', cls: 'RAID bus controller', vendor: 'LSI Logic / Symbios Logic', device: 'MegaRAID SAS-3 3108 [Invader]', driver: 'megaraid_sas' },
      { slot: '0000:06:00.0', cls: 'Ethernet controller', vendor: 'Intel Corporation', device: 'I350 Gigabit Network Connection', driver: 'igb' },
    ]),
    ip_addr: {
      rc: 0,
      stderr: 'Option "-j" is unknown, try "ip -help".',
      stdout:
        '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000\n' +
        '    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00 promiscuity 0 \n' +
        '    inet 127.0.0.1/8 scope host lo\n       valid_lft forever preferred_lft forever\n' +
        '2: eno1: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP group default qlen 1000\n' +
        '    link/ether 08:94:ef:01:02:03 brd ff:ff:ff:ff:ff:ff promiscuity 0 \n' +
        '    inet 10.20.40.7/24 brd 10.20.40.255 scope global noprefixroute eno1\n       valid_lft forever preferred_lft forever\n' +
        '    inet6 fe80::a94:efff:fe01:203/64 scope link noprefixroute \n       valid_lft forever preferred_lft forever\n' +
        '3: eno1.300@eno1: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue state UP group default qlen 1000\n' +
        '    link/ether 08:94:ef:01:02:03 brd ff:ff:ff:ff:ff:ff promiscuity 0 \n' +
        '    vlan protocol 802.1Q id 300 <REORDER_HDR> addrgenmode eui64 numtxqueues 1 numrxqueues 1 gso_max_size 65536 gso_max_segs 65535 \n' +
        '    inet 10.30.0.7/24 brd 10.30.0.255 scope global dynamic eno1.300\n       valid_lft 85000sec preferred_lft 85000sec\n',
    },
    ip_route: { rc: 0, stderr: 'Option "-j" is unknown, try "ip -help".', stdout: 'default via 10.20.40.1 dev eno1 proto static metric 100 \n' },
    ip_route6: { rc: 0, stderr: 'Option "-j" is unknown, try "ip -help".', stdout: '' },
    netsys: netsys(['eno1|1000|up|1|igb|0000:06:00.0', 'eno1.300|1000|up|1||']),
    resolv_conf: resolvConf(['10.20.0.10']),
    adtools: adtoolsNone(),
    services: servicesPlain(STANDARD_SERVICES),
    unit_files: unitFiles(STANDARD_UNIT_FILES),
    hv_loaded: hvLoadedNone(),
    hv_available: hvAvailable('3.10.0-1160.105.1.el7.x86_64', ALL_HV),
  },
  privileged: {
    lvs: lvsJson([['home', 'centos', 236222201856], ['root', 'centos', 53687091200], ['swap', 'centos', 8455716864]]),
    vgs: vgsJson([['centos', 298361339904, 4194304]]),
    pvs: pvsJson([['/dev/sda2', 'centos']]),
  },
};

// ─── Not Linux / not POSIX ───

export const FREEBSD: LinuxHostFixture = {
  synthetic: true,
  description: 'FreeBSD 14 answering SSH',
  uid: 0,
  user: 'root',
  sudo: 'not-installed',
  sections: { uname: uname('14.0-RELEASE', 'amd64', 'FreeBSD'), id: id(0, 'root'), hostname: ok('bsd01\n') },
  privileged: {},
};

export const WINDOWS_OPENSSH: LinuxHostFixture = {
  synthetic: true,
  description: 'Windows Server with OpenSSH (cmd.exe login shell)',
  uid: 0,
  user: 'Administrator',
  sudo: 'not-installed',
  sections: {},
  privileged: {},
  rawExec: () => ({ stdout: '', stderr: "'LC_ALL' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n" }),
};

export const ALL_LINUX_FIXTURES: Record<string, LinuxHostFixture> = {
  RHEL9, RHEL8, UBUNTU2004, UBUNTU2204, UBUNTU2204_NOSUDO, UBUNTU2404, DEBIAN12, SLES15, KVM_ROCKY9, CENTOS7_OLD_TOOLS,
};
