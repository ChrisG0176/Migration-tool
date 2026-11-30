import { assessCapacity } from '../src';

describe('capacity planning', () => {
  it('evaluates plan and wave capacity with explicit headroom', () => {
    const result = assessCapacity({
      planId: 'plan-1', availableVcpu: 12, availableMemoryGb: 32, availableStorageGb: 500,
      workloads: [
        { id: 'vm-a', waveNumber: 1, vcpu: 4, memoryGb: 10, storageGb: 100 },
        { id: 'vm-b', waveNumber: 1, vcpu: 4, memoryGb: 10, storageGb: 200 },
        { id: 'vm-c', waveNumber: 2, vcpu: 4, memoryGb: 10, storageGb: 100 },
      ], headroomPercent: 20,
    });
    expect(result.total.memoryGb).toBe(36);
    expect(result.total.storageGb).toBe(480);
    expect(result.total.vcpu).toBeCloseTo(14.4);
    expect(result.waves.map((wave) => wave.memoryGb)).toEqual([24, 12]);
    expect(result.findings.find((finding) => finding.ruleId === 'capacity.memoryGb.plan')).toMatchObject({ result: 'fail', severity: 'blocker' });
  });

  it('does not guess when capacity facts are incomplete', () => {
    const result = assessCapacity({
      planId: 'plan-2', availableVcpu: null, availableMemoryGb: 16, availableStorageGb: 200,
      workloads: [{ id: 'vm-a', waveNumber: 1, vcpu: null, memoryGb: 4, storageGb: 50 }],
    });
    expect(result.findings.filter((finding) => finding.result === 'unknown').map((finding) => finding.ruleId)).toEqual([
      'capacity.vcpu.plan', 'capacity.vcpu.wave',
    ]);
  });

  it('rejects invalid headroom', () => {
    expect(() => assessCapacity({ planId: 'bad', availableVcpu: 1, availableMemoryGb: 1, availableStorageGb: 1, workloads: [], headroomPercent: -1 })).toThrow(/headroomPercent/);
  });
});
