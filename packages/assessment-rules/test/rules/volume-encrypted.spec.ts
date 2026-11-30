import { volumeEncryptedRule } from '../../src/rules/physical/volume-encrypted.rule';
import { expectWellFormed, only, ubuntu2204, volume, windowsServer2022 } from './helpers';

describe('physical.volume.encrypted', () => {
  it('passes when no volume is encrypted', () => {
    expect(volumeEncryptedRule.evaluate(windowsServer2022())).toEqual([]);
  });

  it('warns for a BitLocker volume; the operator suspends it, not the platform', () => {
    const f = only(volumeEncryptedRule.evaluate(windowsServer2022({ volumes: [volume({ encryption: 'bitlocker' })] })));
    expect(f).toMatchObject({ result: 'warn', severity: 'warning', ref: 'vol-c' });
    expect(f.evidence).toMatchObject({ volumeId: 'vol-c', driveLetter: 'C', encryption: 'bitlocker', tpmPresent: true });
    expect(f.correctiveActions[0]).toMatch(/^Suspend BitLocker on volume C: before capture.*the platform will not do this/);
    expect(f.explanation).toMatch(/never suspends/);
    expectWellFormed(f);
  });

  it('warns for a LUKS volume', () => {
    const v = volume({ id: '/dev/mapper/root', driveLetter: null, mountPoints: ['/'], encryption: 'luks' });
    const f = only(volumeEncryptedRule.evaluate(ubuntu2204({ volumes: [v] })));
    expect(f).toMatchObject({ result: 'warn', ref: '/dev/mapper/root', evidence: { encryption: 'luks', mountPoints: ['/'] } });
    expectWellFormed(f);
  });

  it('is unknown per volume when encryption could not be read', () => {
    const out = volumeEncryptedRule.evaluate(
      windowsServer2022({ volumes: [volume({ encryption: 'unknown' }), volume({ id: 'vol-d', driveLetter: 'D' })] }),
    );
    const f = only(out);
    expect(f).toMatchObject({ result: 'unknown', ref: 'vol-c', evidence: { encryption: 'unknown' } });
    expect(f.correctiveActions[0]).toMatch(/administrator/);
  });

  it('is unknown when no volumes were collected', () => {
    expect(only(volumeEncryptedRule.evaluate(windowsServer2022({ volumes: [] })))).toMatchObject({ result: 'unknown', evidence: { volumeCount: 0 } });
  });
});
