import { bootGen1IdeLimitRule, GEN1_IDE_LIMIT_BYTES } from '../../src/rules/physical/boot-gen1-ide-limit.rule';
import { bootDisk, disk, expectWellFormed, GIB, only, windowsServer2022 } from './helpers';

const bios = { bootMode: 'bios' as const, secureBootEnabled: false, tpmPresent: false, tpmVersion: null };
const big = 2040 * GIB + 1;

describe('physical.boot.gen1-ide-limit', () => {
  it('uses 2040 GiB = 2040 * 2^30 bytes', () => {
    expect(GEN1_IDE_LIMIT_BYTES).toBe(2040 * 2 ** 30);
  });

  it('passes for UEFI regardless of boot disk size', () => {
    expect(bootGen1IdeLimitRule.evaluate(windowsServer2022({ disks: [bootDisk({ sizeBytes: big })] }))).toEqual([]);
  });

  it('passes for BIOS with a boot disk of exactly 2040 GiB and a large data disk', () => {
    const inv = windowsServer2022({ firmware: bios, disks: [bootDisk({ sizeBytes: 2040 * GIB }), disk({ sizeBytes: 4000 * GIB })] });
    expect(bootGen1IdeLimitRule.evaluate(inv)).toEqual([]);
  });

  it('fails as a blocker for a BIOS boot disk over 2040 GiB', () => {
    const f = only(bootGen1IdeLimitRule.evaluate(windowsServer2022({ firmware: bios, disks: [bootDisk({ sizeBytes: big }), disk()] })));
    expect(f).toMatchObject({ result: 'fail', severity: 'blocker', ref: 'disk:serial:BOOT01' });
    expect(f.evidence).toMatchObject({ bootMode: 'bios', sizeBytes: big, limitBytes: GEN1_IDE_LIMIT_BYTES, bootOrSystemDisk: true });
    expectWellFormed(f);
  });

  it('is unknown for BIOS when the boot disk size is unknown', () => {
    const f = only(bootGen1IdeLimitRule.evaluate(windowsServer2022({ firmware: bios, disks: [bootDisk({ sizeBytes: null })] })));
    expect(f).toMatchObject({ result: 'unknown', severity: 'warning', evidence: { sizeBytes: null } });
    expectWellFormed(f);
  });

  it('is unknown when the boot mode is unknown and the boot disk is over the limit', () => {
    const inv = windowsServer2022({ firmware: { ...bios, bootMode: 'unknown' }, disks: [bootDisk({ sizeBytes: big })] });
    expect(only(bootGen1IdeLimitRule.evaluate(inv))).toMatchObject({ result: 'unknown', evidence: { bootMode: 'unknown' } });
  });

  it('is unknown for BIOS when a large disk may be the boot disk', () => {
    const inv = windowsServer2022({ firmware: bios, disks: [disk({ isBoot: null, sizeBytes: big, partitions: [] })] });
    expect(only(bootGen1IdeLimitRule.evaluate(inv))).toMatchObject({ result: 'unknown', evidence: { bootOrSystemDisk: null } });
  });

  it('is unknown for BIOS with no disks', () => {
    expect(only(bootGen1IdeLimitRule.evaluate(windowsServer2022({ firmware: bios, disks: [] }))).result).toBe('unknown');
  });
});
