import { inventoryIncompleteRule } from '../../src/rules/physical/inventory-incomplete.rule';
import { expectWellFormed, only, ubuntu2204, warning, windowsServer2022 } from './helpers';

describe('physical.inventory.incomplete', () => {
  it('passes without privilege gaps', () => {
    expect(inventoryIncompleteRule.evaluate(windowsServer2022())).toEqual([]);
  });

  it('ignores other reasons and irrelevant sections', () => {
    const inv = ubuntu2204({
      warnings: [warning({ section: 'lvm', reason: 'command-missing' }), warning({ section: 'services', reason: 'insufficient-privileges' })],
    });
    expect(inventoryIncompleteRule.evaluate(inv)).toEqual([]);
  });

  it('reports one finding listing every affected section and warning', () => {
    const inv = ubuntu2204({
      collectedAs: { user: 'discovery', elevated: false },
      warnings: [
        warning({ section: 'firmware', message: 'sudo -n dmidecode refused' }),
        warning({ section: 'volumes', ref: '/dev/sda2', message: 'cryptsetup status refused' }),
        warning({ section: 'firmware', ref: 'secureboot', message: 'mokutil refused' }),
        warning({ section: 'nics', message: 'irrelevant' }),
      ],
    });
    const f = only(inventoryIncompleteRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'unknown', severity: 'warning', ref: null });
    expect(f.evidence).toEqual({
      sections: ['firmware', 'volumes'],
      collectedAs: { user: 'discovery', elevated: false },
      warnings: [
        { section: 'firmware', ref: null, reason: 'insufficient-privileges', message: 'sudo -n dmidecode refused' },
        { section: 'volumes', ref: '/dev/sda2', reason: 'insufficient-privileges', message: 'cryptsetup status refused' },
        { section: 'firmware', ref: 'secureboot', reason: 'insufficient-privileges', message: 'mokutil refused' },
      ],
    });
    expect(f.correctiveActions[0]).toMatch(/useSudo/);
    expectWellFormed(f);
  });

  it('suggests an administrator account on Windows', () => {
    const f = only(inventoryIncompleteRule.evaluate(windowsServer2022({ warnings: [warning({ section: 'tpm' })] })));
    expect(f.correctiveActions[0]).toMatch(/local administrator/);
  });
});
