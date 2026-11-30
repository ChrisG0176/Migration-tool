import { diskDynamicRule } from '../../src/rules/physical/disk-dynamic.rule';
import { disk, expectWellFormed, only, windowsServer2022 } from './helpers';

describe('physical.disk.dynamic', () => {
  it('passes when every disk is basic', () => {
    expect(diskDynamicRule.evaluate(windowsServer2022())).toEqual([]);
  });

  it('fails as a blocker for each dynamic disk with the disk facts as evidence', () => {
    const inv = windowsServer2022({
      disks: [disk({ key: 'disk:serial:D1', isDynamic: true, sizeBytes: 1000 }), disk({ key: 'disk:serial:D2' })],
    });
    const f = only(diskDynamicRule.evaluate(inv));
    expect(f).toMatchObject({ ruleId: 'physical.disk.dynamic', ruleVersion: 1, result: 'fail', severity: 'blocker', ref: 'disk:serial:D1' });
    expect(f.evidence).toMatchObject({ diskKey: 'disk:serial:D1', isDynamic: true, sizeBytes: 1000, osName: 'Microsoft Windows Server 2022 Standard' });
    expect(f.correctiveActions.join(' ')).toMatch(/dynamic to basic before capture/);
    expectWellFormed(f);
  });

  it('is unknown for a disk whose dynamic flag could not be read', () => {
    const f = only(diskDynamicRule.evaluate(windowsServer2022({ disks: [disk({ isDynamic: null })] })));
    expect(f).toMatchObject({ result: 'unknown', severity: 'warning', ref: 'disk:serial:DATA01', evidence: { isDynamic: null } });
    expectWellFormed(f);
  });

  it('is unknown when no disks were collected', () => {
    const f = only(diskDynamicRule.evaluate(windowsServer2022({ disks: [] })));
    expect(f).toMatchObject({ result: 'unknown', ref: null, evidence: { diskCount: 0 } });
  });
});
