import { alreadyVirtualRule } from '../../src/rules/physical/already-virtual.rule';
import { expectWellFormed, only, windowsServer2022 } from './helpers';

const hw = windowsServer2022().hardware;

describe('physical.already-virtual', () => {
  it('passes for physical hardware', () => {
    expect(alreadyVirtualRule.evaluate(windowsServer2022())).toEqual([]);
  });

  it('warns and points to the V2V workflow for a Hyper-V VM', () => {
    const inv = windowsServer2022({
      hardware: { ...hw, isVirtual: true, virtualPlatform: 'hyperv', manufacturer: 'Microsoft Corporation', model: 'Virtual Machine' },
    });
    const f = only(alreadyVirtualRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'warn', severity: 'warning', ref: null });
    expect(f.evidence).toEqual({ isVirtual: true, virtualPlatform: 'hyperv', manufacturer: 'Microsoft Corporation', model: 'Virtual Machine' });
    expect(f.title).toMatch(/use the V2V workflow/);
    expect(f.correctiveActions.join(' ')).toMatch(/use the V2V workflow/);
    expectWellFormed(f);
  });

  it('warns for a VM on another hypervisor without pointing to the Hyper-V V2V workflow', () => {
    const f = only(alreadyVirtualRule.evaluate(windowsServer2022({ hardware: { ...hw, isVirtual: true, virtualPlatform: 'vmware' } })));
    expect(f).toMatchObject({ result: 'warn', evidence: { virtualPlatform: 'vmware' } });
    expect(f.correctiveActions.join(' ')).not.toMatch(/use the V2V workflow/);
    expectWellFormed(f);
  });

  it('gives no finding when isVirtual is unknown (covered by physical.inventory.incomplete)', () => {
    expect(alreadyVirtualRule.evaluate(windowsServer2022({ hardware: { ...hw, isVirtual: null } }))).toEqual([]);
  });
});
