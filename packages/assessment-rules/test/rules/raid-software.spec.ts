import { raidSoftwareRule } from '../../src/rules/physical/raid-software.rule';
import { expectWellFormed, only, ubuntu2204, volume, warning, windowsServer2022 } from './helpers';

describe('physical.raid.software', () => {
  it('passes without software RAID', () => {
    expect(raidSoftwareRule.evaluate(ubuntu2204())).toEqual([]);
  });

  it('warns for an mdadm array with level, state and members as evidence', () => {
    const inv = ubuntu2204({ softwareRaid: [{ name: '/dev/md0', level: 'raid1', state: 'clean', memberDevices: ['/dev/sda1', '/dev/sdb1'] }] });
    const f = only(raidSoftwareRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'warn', severity: 'warning', ref: '/dev/md0' });
    expect(f.evidence).toEqual({ name: '/dev/md0', level: 'raid1', state: 'clean', memberDevices: ['/dev/sda1', '/dev/sdb1'], osFamily: 'linux' });
    expectWellFormed(f);
  });

  it('warns for a Windows dynamic mirror', () => {
    const inv = windowsServer2022({ softwareRaid: [{ name: 'vol-mirror', level: 'mirror', state: 'healthy', memberDevices: ['disk:serial:A', 'disk:serial:B'] }] });
    expect(only(raidSoftwareRule.evaluate(inv))).toMatchObject({ result: 'warn', ref: 'vol-mirror', evidence: { level: 'mirror', osFamily: 'windows' } });
  });

  it('warns for an md-raid volume not described in softwareRaid, once', () => {
    const md = volume({ id: '/dev/md1', kind: 'md-raid', driveLetter: null, mountPoints: ['/data'] });
    const listed = volume({ id: '/dev/md0', kind: 'md-raid', driveLetter: null, mountPoints: ['/'] });
    const inv = ubuntu2204({ volumes: [md, listed], softwareRaid: [{ name: '/dev/md0', level: 'raid1', state: null, memberDevices: [] }] });
    const out = raidSoftwareRule.evaluate(inv);
    expect(out.map((f) => f.ref)).toEqual(['/dev/md0', '/dev/md1']);
    expect(out[1].evidence).toMatchObject({ volumeId: '/dev/md1', kind: 'md-raid', mountPoints: ['/data'] });
  });

  it('is unknown when nothing was found but the raid section has a gap', () => {
    const inv = ubuntu2204({ warnings: [warning({ section: 'raid', reason: 'insufficient-privileges', message: 'sudo -n refused' })] });
    const f = only(raidSoftwareRule.evaluate(inv));
    expect(f).toMatchObject({ result: 'unknown', ref: null });
    expect(f.evidence).toEqual({ raidWarnings: [{ ref: null, reason: 'insufficient-privileges', message: 'sudo -n refused' }] });
  });

  it('ignores not-applicable raid warnings', () => {
    expect(raidSoftwareRule.evaluate(ubuntu2204({ warnings: [warning({ section: 'raid', reason: 'not-applicable' })] }))).toEqual([]);
  });
});
