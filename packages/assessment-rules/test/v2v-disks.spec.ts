import { assessHyperVVmDisks } from '../src';

const disk = (overrides: Record<string, unknown> = {}) => ({
  controllerType: 'SCSI' as const, controllerNumber: 0, controllerLocation: 0, path: 'D:\\vm.vhdx',
  isPassThrough: false, format: 'VHDX' as const, vhdType: 'Dynamic' as const, virtualSizeGb: 80, fileSizeGb: 20, parentPath: null,
  ...overrides,
});

describe('V2V disk format assessment', () => {
  it('accepts ordinary VHD and VHDX disks without findings', () => {
    expect(assessHyperVVmDisks([disk(), disk({ format: 'VHD' })])).toEqual([]);
  });

  it('blocks pass-through, VHDSet, and non-flattened differencing disks', () => {
    const findings = assessHyperVVmDisks([
      disk({ isPassThrough: true }),
      disk({ format: 'VHDSet' }),
      disk({ vhdType: 'Differencing', parentPath: 'D:\\parent.vhdx' }),
    ]);
    expect(findings).toHaveLength(3);
    expect(findings.every((finding) => finding.result === 'fail' && finding.severity === 'blocker')).toBe(true);
  });

  it('does not guess when a differencing parent or format is missing', () => {
    expect(assessHyperVVmDisks([disk({ vhdType: 'Differencing', parentPath: null })])[0]).toMatchObject({ result: 'unknown', severity: 'warning' });
    expect(assessHyperVVmDisks([disk({ format: 'Unknown' })])[0]).toMatchObject({ result: 'unknown', severity: 'warning' });
  });
});
