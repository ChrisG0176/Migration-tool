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
    expect(report.strategy).toEqual({
      method: 'live-migration',
      eligible: false,
      blockingCheckIds: ['disk-format', 'host-capability-probe'],
    });
  });

  it('fails when a planned VM is absent', () => {
    const report = evaluateHyperVPreflight({ plan, sourceHost, targetHost, vms: [] });
    expect(report.result).toBe('fail');
    expect(report.checks.find((item) => item.id === 'source-vms-present')?.result).toBe('fail');
    expect(report.strategy.eligible).toBe(false);
    expect(report.strategy.blockingCheckIds).toContain('source-vms-present');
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

  it('marks a strategy eligible only when every preflight check passes', () => {
    const report = evaluateHyperVPreflight({
      plan,
      sourceHost,
      targetHost,
      vms: [vm],
      capabilityProbeRegistered: true,
    });

    expect(report.strategy.method).toBe('live-migration');
    expect(report.strategy.eligible).toBe(false);
    expect(report.strategy.blockingCheckIds).toEqual(['disk-format', 'host-capability-probe']);
  });

  it('uses a supplied passing capability probe as preflight evidence', () => {
    const report = evaluateHyperVPreflight({
      plan, sourceHost, targetHost, vms: [{ ...vm, vm: { ...vm.vm, disks: [{ ...vm.vm.disks[0], format: 'VHDX' as const, vhdType: 'Dynamic' as const, isPassThrough: false }] } }],
      capabilityProbe: { result: 'pass', summary: 'Read-only capability probe passed', evidence: { compareVm: 'clean', targetNameCollision: false } },
    });
    expect(report.checks.find((item) => item.id === 'host-capability-probe')).toMatchObject({ result: 'pass', evidence: { compareVm: 'clean' } });
    expect(report.strategy.eligible).toBe(true);
  });

  it('blocks a strategy when the capability probe reports a collision or incompatibility', () => {
    const report = evaluateHyperVPreflight({
      plan, sourceHost, targetHost, vms: [vm],
      capabilityProbe: { result: 'fail', summary: 'Target VM name already exists', evidence: { targetNameCollision: true } },
    });
    expect(report.strategy.eligible).toBe(false);
    expect(report.strategy.blockingCheckIds).toContain('host-capability-probe');
  });
});
