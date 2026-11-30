import { diskMbrOver2TibRule, MBR_LIMIT_BYTES } from '../../src/rules/physical/disk-mbr-over-2tib.rule';
import { disk, expectWellFormed, only, TIB, windowsServer2022 } from './helpers';

describe('physical.disk.mbr-over-2tib', () => {
  it('uses 2 TiB = 2^41 bytes', () => {
    expect(MBR_LIMIT_BYTES).toBe(2 ** 41);
  });

  it('passes for an MBR disk of exactly 2 TiB and for a large GPT disk', () => {
    const inv = windowsServer2022({ disks: [disk({ partitionStyle: 'mbr', sizeBytes: 2 * TIB }), disk({ key: 'g', sizeBytes: 10 * TIB })] });
    expect(diskMbrOver2TibRule.evaluate(inv)).toEqual([]);
  });

  it('warns for an MBR disk over 2 TiB with size and limit as evidence', () => {
    const f = only(diskMbrOver2TibRule.evaluate(windowsServer2022({ disks: [disk({ partitionStyle: 'mbr', sizeBytes: 2 * TIB + 1 })] })));
    expect(f).toMatchObject({ result: 'warn', severity: 'warning', ref: 'disk:serial:DATA01' });
    expect(f.evidence).toMatchObject({ partitionStyle: 'mbr', sizeBytes: 2 * TIB + 1, limitBytes: 2 ** 41 });
    expectWellFormed(f);
  });

  it('is unknown for an MBR disk of unknown size, and an unknown-style disk over 2 TiB', () => {
    const inv = windowsServer2022({
      disks: [
        disk({ key: 'a', partitionStyle: 'mbr', sizeBytes: null }),
        disk({ key: 'b', partitionStyle: 'unknown', sizeBytes: 3 * TIB }),
        disk({ key: 'c', partitionStyle: 'unknown', sizeBytes: TIB }),
      ],
    });
    const out = diskMbrOver2TibRule.evaluate(inv);
    expect(out.map((f) => [f.ref, f.result])).toEqual([
      ['a', 'unknown'],
      ['b', 'unknown'],
    ]);
  });

  it('is unknown when no disks were collected', () => {
    expect(only(diskMbrOver2TibRule.evaluate(windowsServer2022({ disks: [] }))).result).toBe('unknown');
  });
});
