import { evaluateHyperVPreflight } from './hyperv-migration.preflight';

const plan = {
  id: 'plan-1', sourceHostId: 'host-a', targetHostId: 'host-b', vmIds: ['vm-1'], method: 'live-migration' as const,
  storageMapping: [{ sourceStoragePool: 'src', targetStoragePool: 'target', sourceVmIds: ['vm-1'] }],
  networkMapping: [{ sourceSwitch: 'old', targetSwitch: 'new' }],
};

const sourceHost = { host: { id: 'host-a', totalRamGb: 64, freeRamGb: 48, storagePools: [] }, switches: [{ name: 'old' }] };
const targetHost = { host: { id: 'host-b', totalRamGb: 64, freeRamGb: 48, storagePools: [{ name: 'target', path: 'D:\\VMs', freeGb: 200 }] }, switches: [{ name: 'new' }] };
const vm = { host: { id: 'host-a' }, vm: { id: 'vm-1', hostId: 'host-a', presence: 'present', memoryAssignedGb: 8, memoryStartupGb: 4, disks: [{ virtualSizeGb: 80, path: 'C:\\vm.vhdx' }], nics: [{ switchName: 'old' }] } };

describe('evaluateHyperVPreflight', () => {
  it('passes inventory-backed checks but remains unknown without live capability evidence', () => {
    const report = evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms: [vm] }, new Date('2026-01-01T00:00:00.000Z'));
    expect(report.result).toBe('unknown');
    expect(report.checks.find((item) => item.id === 'target-memory-capacity')?.result).toBe('pass');
    expect(report.checks.find((item) => item.id === 'storage-capacity')?.result).toBe('pass');
    expect(report.checks.find((item) => item.id === 'host-capability-probe')?.result).toBe('unknown');
  });

  it('fails when a planned VM is absent', () => {
    const report = evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms: [] });
    expect(report.result).toBe('fail');
    expect(report.checks.find((item) => item.id === 'source-vms-present')?.result).toBe('fail');
  });

  it('blocks unsupported disk formats in the preflight report', () => {
    const report = evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms: [{ ...vm, vm: { ...vm.vm, disks: [{ ...vm.vm.disks[0], format: 'VHDSet' as const }] } }] });
    expect(report.result).toBe('fail');
    expect(report.checks.find((item) => item.id === 'disk-format')).toMatchObject({ result: 'fail' });
  });

  it('fails when a connected source switch has no mapping', () => {
    const report = evaluateHyperVPreflight({
      plan: { ...plan, networkMapping: [] }, sourceHost, targetHost, vms: [vm],
    });
    expect(report.checks.find((item) => item.id === 'network-mapping')).toMatchObject({ result: 'fail' });
    expect(report.checks.find((item) => item.id === 'network-mapping')?.evidence).toEqual(
      expect.objectContaining({ missingSourceSwitches: ['old'] }),
    );
  });
});
