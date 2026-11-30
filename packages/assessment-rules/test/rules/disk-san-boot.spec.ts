import { diskSanBootRule } from '../../src/rules/physical/disk-san-boot.rule';
import { bootDisk, disk, expectWellFormed, only, partition, windowsServer2022 } from './helpers';

describe('physical.disk.san-boot', () => {
  it('passes for a local boot disk, even with a remote data disk', () => {
    const inv = windowsServer2022({ disks: [bootDisk(), disk({ isRemote: true, busType: 'iSCSI' })] });
    expect(diskSanBootRule.evaluate(inv)).toEqual([]);
  });

  it('fails as a blocker when the boot disk is remote', () => {
    const inv = windowsServer2022({ disks: [bootDisk({ isRemote: true, busType: 'iSCSI' }), disk()] });
    const f = only(diskSanBootRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'fail', severity: 'blocker', ref: 'disk:serial:BOOT01' });
    expect(f.evidence).toMatchObject({ isRemote: true, busType: 'iSCSI', isBoot: true, bootOrSystemDisk: true });
    expectWellFormed(f);
  });

  it('identifies the boot disk from partition flags (ESP only)', () => {
    const d = disk({ key: 'disk:wwn:esp', isBoot: null, isSystem: null, isRemote: true, partitions: [partition({ isEsp: true })] });
    const f = only(diskSanBootRule.evaluate(windowsServer2022({ disks: [d] })));
    expect(f).toMatchObject({ result: 'fail', ref: 'disk:wwn:esp' });
  });

  it('is unknown when the boot disk remoteness is unknown', () => {
    const f = only(diskSanBootRule.evaluate(windowsServer2022({ disks: [bootDisk({ isRemote: null }), disk()] })));
    expect(f).toMatchObject({ result: 'unknown', severity: 'warning', ref: 'disk:serial:BOOT01', evidence: { isRemote: null } });
    expectWellFormed(f);
  });

  it('is unknown for a remote disk whose boot role is unknown', () => {
    const d = disk({ isBoot: null, isRemote: true, partitions: [] });
    const f = only(diskSanBootRule.evaluate(windowsServer2022({ disks: [d] })));
    expect(f).toMatchObject({ result: 'unknown', evidence: { bootOrSystemDisk: null, isRemote: true } });
  });

  it('is unknown when no disks were collected', () => {
    expect(only(diskSanBootRule.evaluate(windowsServer2022({ disks: [] }))).result).toBe('unknown');
  });
});
