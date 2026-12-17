import type { HyperVHostInventoryV1 } from '@pwt-ms/types';
import { evaluatePhysicalToHyperV } from '../src';
import { ubuntu2204, windowsServer2022, GIB } from './rules/helpers';

function host(overrides: Partial<HyperVHostInventoryV1> = {}): HyperVHostInventoryV1 {
  return {
    hostname: 'hv01', fqdn: null, osCaption: 'Windows Server 2022', osBuild: '20348', cpuModel: 'Xeon',
    cpuSockets: 2, cpuCoresPerSocket: 64, cpuLogicalProcessors: 128, totalRamGb: 512, freeRamGb: 512,
    numaNodes: 2, hypervVersion: '10.0', clusterName: null,
    capabilities: { liveMigrationEnabled: true, liveMigrationAuthType: 'Kerberos', maxSimultaneousLiveMigrations: 2, useAnyNetworkForMigration: false, migrationNetworks: [], supportedVmConfigVersions: ['10.0'], defaultVmConfigVersion: '10.0', defaultVirtualMachinePath: null, defaultVirtualHardDiskPath: null, supportedGuestOs: [{ family: 'windows' }, { family: 'linux' }] },
    storage: [{ name: 'data', path: 'D:\\VMs', type: 'Local', totalGb: 2000, freeGb: 1200 }], ...overrides,
  };
}

describe('M3 target-aware physical-to-Hyper-V rules', () => {
  it('passes when CPU, memory, and selected storage fit', () => {
    expect(evaluatePhysicalToHyperV({ source: windowsServer2022(), target: host(), targetStoragePath: 'D:\\VMs' })).toEqual([]);
  });

  it('returns deterministic blockers for CPU, memory, and storage overcommit', () => {
    const result = evaluatePhysicalToHyperV({
      source: windowsServer2022({ disks: [{ ...windowsServer2022().disks[0], sizeBytes: 900 * GIB }] }),
      target: host({ cpuLogicalProcessors: 4, freeRamGb: 1, storage: [{ name: 'data', path: 'D:\\VMs', type: 'Local', totalGb: 1000, freeGb: 10 }] }),
      targetStoragePath: 'D:\\VMs',
    });
    expect(result.map((x) => x.ruleId)).toEqual(['target.cpu.capacity', 'target.memory.capacity', 'target.storage.capacity']);
    expect(result.every((x) => x.result === 'fail' && x.severity === 'blocker')).toBe(true);
  });

  it('does not guess when target storage or source capacity is unknown', () => {
    const result = evaluatePhysicalToHyperV({ source: windowsServer2022({ disks: [{ ...windowsServer2022().disks[0], sizeBytes: null }] }), target: host() });
    expect(result.map((x) => x.result)).toEqual(['unknown']);
  });

  it('blocks an unmapped connected NIC', () => {
    const source = windowsServer2022({ nics: [{ name: 'Ethernet0', description: null, macAddress: '00:11:22:33:44:55', ipAddresses: [], gateways: [], dnsServers: [], dhcpEnabled: false, speedMbps: 1000, connected: true, driver: null, vlanId: null }] });
    const result = evaluatePhysicalToHyperV({ source, target: host(), targetStoragePath: 'D:\\VMs', networkMappings: {}, targetSwitchNames: ['External'] });
    expect(result.find((x) => x.ruleId === 'target.network.mapping')).toMatchObject({ result: 'fail', severity: 'blocker' });
  });

  it('enforces the BIOS/UEFI to VM-generation mapping', () => {
    const result = evaluatePhysicalToHyperV({ source: windowsServer2022(), target: host(), requestedGeneration: 1 });
    expect(result.find((x) => x.ruleId === 'target.boot.generation')).toMatchObject({ result: 'fail', severity: 'blocker' });
  });

  it('requires the approved Linux Secure Boot template and guest drivers', () => {
    const source = ubuntu2204({
      hypervGuestSupport: { modulesLoaded: [], modulesAvailable: ['hv_vmbus'] },
    });
    const result = evaluatePhysicalToHyperV({
      source, target: host(), requestedGeneration: 2, requestedSecureBoot: true,
    });
    expect(result.map((x) => x.ruleId)).toEqual(expect.arrayContaining([
      'target.boot.generation', 'target.boot.secure-boot', 'target.linux.hyperv-drivers',
    ]));
    expect(result.find((x) => x.ruleId === 'target.linux.hyperv-drivers')).toMatchObject({ result: 'fail' });
    expect(result.find((x) => x.ruleId === 'target.boot.secure-boot')).toMatchObject({ result: 'fail' });
  });

  it('returns unknown when Linux driver evidence is absent', () => {
    const result = evaluatePhysicalToHyperV({ source: ubuntu2204({ hypervGuestSupport: null }), target: host() });
    expect(result.find((x) => x.ruleId === 'target.linux.hyperv-drivers')).toMatchObject({ result: 'unknown' });
  });

  it('rejects an unsupported target VM configuration version', () => {
    const result = evaluatePhysicalToHyperV({
      source: windowsServer2022(), target: host(), requestedVmConfigVersion: '12.0',
    });
    expect(result.find((x) => x.ruleId === 'target.vm.config-version')).toMatchObject({ result: 'fail', severity: 'blocker' });
  });

  it('does not claim Windows storage compatibility when a driver is missing', () => {
    const result = evaluatePhysicalToHyperV({
      source: windowsServer2022({ storageControllers: [{ name: 'controller', driver: null, type: 'RAID' }] }), target: host(),
    });
    expect(result.find((x) => x.ruleId === 'target.windows.storage-driver')).toMatchObject({ result: 'unknown' });
  });

  it('fails closed when the target guest capability matrix is absent', () => {
    const { supportedGuestOs: _ignored, ...withoutMatrix } = host().capabilities;
    const result = evaluatePhysicalToHyperV({ source: windowsServer2022(), target: host({ capabilities: withoutMatrix }) });
    expect(result.find((x) => x.ruleId === 'target.guest.capability')).toMatchObject({ result: 'unknown', severity: 'warning' });
  });

  it('accepts a source covered by the explicit target guest matrix', () => {
    const result = evaluatePhysicalToHyperV({ source: ubuntu2204(), target: host({ capabilities: { ...host().capabilities, supportedGuestOs: [{ family: 'linux', distributionIds: ['ubuntu'] }] } }) });
    expect(result.find((x) => x.ruleId === 'target.guest.capability')).toBeUndefined();
  });

  it('blocks a source excluded by the explicit target guest matrix', () => {
    const result = evaluatePhysicalToHyperV({ source: windowsServer2022(), target: host({ capabilities: { ...host().capabilities, supportedGuestOs: [{ family: 'linux', distributionIds: ['ubuntu'] }] } }) });
    expect(result.find((x) => x.ruleId === 'target.guest.capability')).toMatchObject({ result: 'fail', severity: 'blocker' });
  });
});
