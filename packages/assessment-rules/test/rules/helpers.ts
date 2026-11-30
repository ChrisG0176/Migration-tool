import type {
  AssessmentFindingV1,
  PhysicalDiscoveryResultV1,
  PhysicalDiscoveryWarning,
  PhysicalDiskV1,
  PhysicalPartitionV1,
  PhysicalVolumeV1,
} from '@pwt-ms/types';

export const GIB = 2 ** 30;
export const TIB = 2 ** 40;

export function partition(o: Partial<PhysicalPartitionV1> = {}): PhysicalPartitionV1 {
  return { number: 1, offsetBytes: 1048576, sizeBytes: 100 * GIB, type: null, isBoot: false, isSystem: false, isEsp: false, volumeId: null, ...o };
}

/** A local, basic, GPT, non-boot 500 GiB disk unless overridden. */
export function disk(o: Partial<PhysicalDiskV1> = {}): PhysicalDiskV1 {
  return {
    key: 'disk:serial:DATA01',
    number: 1,
    devicePath: '\\\\.\\PHYSICALDRIVE1',
    model: 'Dell PERC H740P',
    serialNumber: 'DATA01',
    busType: 'RAID',
    sizeBytes: 500 * GIB,
    partitionStyle: 'gpt',
    isBoot: false,
    isSystem: false,
    isDynamic: false,
    isRemote: false,
    partitions: [partition()],
    ...o,
  };
}

/** The boot/system disk of a clean UEFI server. */
export function bootDisk(o: Partial<PhysicalDiskV1> = {}): PhysicalDiskV1 {
  return disk({
    key: 'disk:serial:BOOT01',
    number: 0,
    devicePath: '\\\\.\\PHYSICALDRIVE0',
    serialNumber: 'BOOT01',
    sizeBytes: 480 * GIB,
    isBoot: true,
    isSystem: true,
    partitions: [
      partition({ number: 1, sizeBytes: 100 * 2 ** 20, isEsp: true, isSystem: true }),
      partition({ number: 2, sizeBytes: 479 * GIB, isBoot: true, volumeId: 'vol-c' }),
    ],
    ...o,
  });
}

export function volume(o: Partial<PhysicalVolumeV1> = {}): PhysicalVolumeV1 {
  return {
    id: 'vol-c',
    kind: 'partition',
    mountPoints: ['C:\\'],
    driveLetter: 'C',
    label: null,
    fileSystem: 'NTFS',
    sizeBytes: 479 * GIB,
    freeBytes: 200 * GIB,
    encryption: 'none',
    diskKeys: ['disk:serial:BOOT01'],
    ...o,
  };
}

export function warning(o: Partial<PhysicalDiscoveryWarning> = {}): PhysicalDiscoveryWarning {
  return { section: 'volumes', ref: null, reason: 'insufficient-privileges', message: 'Access denied', ...o };
}

/** Minimal valid inventory: clean UEFI Windows Server 2022 on physical hardware, one boot disk, one data disk. */
export function windowsServer2022(o: Partial<PhysicalDiscoveryResultV1> = {}): PhysicalDiscoveryResultV1 {
  return {
    schemaVersion: 1,
    scriptVersion: 'windows-inventory/2026-11-19.1',
    os: {
      family: 'windows',
      name: 'Microsoft Windows Server 2022 Standard',
      version: '10.0.20348',
      build: '20348.2340',
      distributionId: null,
      kernelVersion: null,
      hostname: 'SRV01',
      fqdn: 'srv01.corp.example',
      domain: 'corp.example',
      domainJoined: true,
      lastBootAt: '2026-11-01T00:00:00Z',
      installedAt: '2023-01-01T00:00:00Z',
    },
    hardware: {
      manufacturer: 'Dell Inc.',
      model: 'PowerEdge R740',
      serialNumber: 'ABC1234',
      isVirtual: false,
      virtualPlatform: null,
      cpuModel: 'Intel Xeon Gold 6230',
      cpuSockets: 2,
      cpuCores: 40,
      cpuLogicalProcessors: 80,
      memoryBytes: 256 * GIB,
      architecture: 'x64',
    },
    firmware: { bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0' },
    disks: [bootDisk(), disk()],
    volumes: [volume(), volume({ id: 'vol-d', driveLetter: 'D', mountPoints: ['D:\\'], diskKeys: ['disk:serial:DATA01'] })],
    lvm: null,
    softwareRaid: [],
    storageControllers: [{ name: 'PERC H740P', driver: 'percsas3', type: 'RAID' }],
    nics: [],
    services: [],
    installedFeatures: ['FileAndStorage-Services'],
    hypervGuestSupport: null,
    utilisation: null,
    collectedAs: { user: 'CORP\\svc-discovery', elevated: true },
    warnings: [],
    rawOutputSha256: '0'.repeat(64),
    ...o,
  };
}

/** Minimal valid inventory: Ubuntu 22.04 on BIOS hardware, all hv_* modules available. */
export function ubuntu2204(o: Partial<PhysicalDiscoveryResultV1> = {}): PhysicalDiscoveryResultV1 {
  const base = windowsServer2022();
  return {
    ...base,
    scriptVersion: 'linux-inventory/2026-11-19.1',
    os: {
      ...base.os,
      family: 'linux',
      name: 'Ubuntu 22.04.4 LTS',
      version: '22.04',
      build: null,
      distributionId: 'ubuntu',
      kernelVersion: '5.15.0-105-generic',
    },
    firmware: { bootMode: 'bios', secureBootEnabled: false, tpmPresent: false, tpmVersion: null },
    disks: [bootDisk({ key: 'disk:wwn:0x5000c500a1', number: null, devicePath: '/dev/sda', partitionStyle: 'mbr', sizeBytes: 900 * GIB })],
    volumes: [volume({ id: '/dev/sda1', driveLetter: null, mountPoints: ['/'], fileSystem: 'ext4', diskKeys: ['disk:wwn:0x5000c500a1'] })],
    installedFeatures: null,
    hypervGuestSupport: {
      modulesLoaded: [],
      modulesAvailable: ['hv_vmbus', 'hv_storvsc', 'hv_netvsc', 'hv_utils'],
    },
    collectedAs: { user: 'discovery', elevated: true },
    ...o,
  };
}

export function only(findings: AssessmentFindingV1[]): AssessmentFindingV1 {
  expect(findings).toHaveLength(1);
  return findings[0];
}

/** Every finding must carry the fields an operator relies on. */
export function expectWellFormed(f: AssessmentFindingV1): void {
  expect(f.title.length).toBeGreaterThan(0);
  expect(f.explanation.length).toBeGreaterThan(20);
  expect(Object.keys(f.evidence).length).toBeGreaterThan(0);
  expect(f.correctiveActions.length).toBeGreaterThan(0);
  for (const a of f.correctiveActions) expect(a).not.toMatch(/the platform will (suspend|convert|change|modify|unlock)/i);
}
