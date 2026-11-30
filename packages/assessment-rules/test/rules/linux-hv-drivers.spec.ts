import { linuxHvDriversRule } from '../../src/rules/physical/linux-hv-drivers.rule';
import { expectWellFormed, only, ubuntu2204, windowsServer2022 } from './helpers';

describe('physical.linux.hv-drivers', () => {
  it('passes when all required modules are available', () => {
    expect(linuxHvDriversRule.evaluate(ubuntu2204())).toEqual([]);
  });

  it('counts loaded and available modules together', () => {
    const inv = ubuntu2204({ hypervGuestSupport: { modulesLoaded: ['hv_vmbus'], modulesAvailable: ['hv_storvsc', 'hv_netvsc'] } });
    expect(linuxHvDriversRule.evaluate(inv)).toEqual([]);
  });

  it('fails as a blocker listing the missing modules', () => {
    const inv = ubuntu2204({ hypervGuestSupport: { modulesLoaded: [], modulesAvailable: ['hv_vmbus'] } });
    const f = only(linuxHvDriversRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'fail', severity: 'blocker', ref: null });
    expect(f.evidence).toEqual({
      kernelVersion: '5.15.0-105-generic',
      distributionId: 'ubuntu',
      required: ['hv_vmbus', 'hv_storvsc', 'hv_netvsc'],
      missing: ['hv_storvsc', 'hv_netvsc'],
      modulesLoaded: [],
      modulesAvailable: ['hv_vmbus'],
    });
    expectWellFormed(f);
  });

  it('is unknown when guest support was not collected', () => {
    const f = only(linuxHvDriversRule.evaluate(ubuntu2204({ hypervGuestSupport: null })));
    expect(f).toMatchObject({ result: 'unknown', severity: 'warning', evidence: { hypervGuestSupport: null } });
    expectWellFormed(f);
  });

  it('gives no finding for Windows', () => {
    expect(linuxHvDriversRule.evaluate(windowsServer2022())).toEqual([]);
  });
});
