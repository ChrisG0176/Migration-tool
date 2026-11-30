import type { PhysicalOsV1 } from '@pwt-ms/types';
import { osSupportedRule } from '../../src/rules/physical/os-supported.rule';
import { expectWellFormed, only, ubuntu2204, windowsServer2022 } from './helpers';

const win = (os: Partial<PhysicalOsV1>) => windowsServer2022({ os: { ...windowsServer2022().os, ...os } });
const lin = (os: Partial<PhysicalOsV1>) => ubuntu2204({ os: { ...ubuntu2204().os, ...os } });

describe('physical.os.supported', () => {
  describe('windows', () => {
    it.each([
      ['Microsoft Windows Server 2022 Standard', '10.0.20348'],
      ['Microsoft Windows Server 2012 R2 Datacenter', '6.3.9600'],
      ['Microsoft Windows Server 2012 Standard', '6.2.9200'],
      ['Microsoft Windows 11 Pro', '10.0.22631'],
      ['Microsoft Windows 10 Enterprise', '10.0.19045'],
      [null, '10.0.17763'],
      ['Microsoft Windows Server 2019 Standard', null],
      ['Microsoft Windows 10 Pro', null],
    ])('passes for %s (%s)', (name, version) => {
      expect(osSupportedRule.evaluate(win({ name, version }))).toEqual([]);
    });

    it('fails as a blocker for Windows Server 2008 R2 with the NT version as evidence', () => {
      const f = only(osSupportedRule.evaluate(win({ name: 'Microsoft Windows Server 2008 R2 Standard', version: '6.1.7601' })));
      expect(f).toMatchObject({ result: 'fail', severity: 'blocker', ref: null });
      expect(f.evidence).toMatchObject({
        family: 'windows',
        name: 'Microsoft Windows Server 2008 R2 Standard',
        version: '6.1.7601',
        ntVersion: '6.1',
      });
      expectWellFormed(f);
    });

    it('fails for client Windows 8.1 (NT 6.3)', () => {
      expect(only(osSupportedRule.evaluate(win({ name: 'Microsoft Windows 8.1 Pro', version: '6.3.9600' }))).result).toBe('fail');
    });

    it('fails from the name when the version is missing', () => {
      const s2003 = only(osSupportedRule.evaluate(win({ name: 'Microsoft Windows Server 2003', version: null })));
      expect(s2003).toMatchObject({ result: 'fail', evidence: { serverYearFromName: 2003 } });
      expect(only(osSupportedRule.evaluate(win({ name: 'Microsoft Windows 7 Professional', version: null }))).result).toBe('fail');
    });

    it('is unknown for NT 6.3 without a name (Server 2012 R2 or Windows 8.1)', () => {
      expect(only(osSupportedRule.evaluate(win({ name: null, version: '6.3.9600' })))).toMatchObject({ result: 'unknown', severity: 'warning' });
    });

    it('is unknown when name and version are missing', () => {
      const f = only(osSupportedRule.evaluate(win({ name: null, version: null })));
      expect(f).toMatchObject({ result: 'unknown', evidence: { name: null, version: null } });
      expectWellFormed(f);
    });
  });

  describe('linux', () => {
    it.each([
      ['ubuntu', '18.04'],
      ['ubuntu', '24.04'],
      ['rhel', '7.9'],
      ['centos', '7'],
      ['rocky', '9.3'],
      ['almalinux', '8.9'],
      ['ol', '7.9'],
      ['debian', '10'],
      ['debian', '12'],
      ['sles', '12.5'],
      ['sles', '15.5'],
      ['SLES_SAP', '15.4'],
    ])('passes for %s %s', (distributionId, version) => {
      expect(osSupportedRule.evaluate(lin({ distributionId, version }))).toEqual([]);
    });

    it.each([
      ['ubuntu', '16.04', 'Ubuntu 16.04.7 LTS'],
      ['centos', '6.10', 'CentOS release 6.10'],
      ['rhel', '6.10', 'RHEL 6.10'],
      ['debian', '9', 'Debian GNU/Linux 9 (stretch)'],
      ['sles', '11.4', 'SLES 11 SP4'],
      ['ol', '6.10', 'Oracle Linux 6.10'],
    ])('fails as a blocker for %s %s', (distributionId, version, name) => {
      const f = only(osSupportedRule.evaluate(lin({ distributionId, version, name })));
      expect(f).toMatchObject({ result: 'fail', severity: 'blocker' });
      expect(f.evidence).toMatchObject({ distributionId, version, parsedVersion: version.replace('.04', '.4'), versionSource: 'version' });
      expectWellFormed(f);
    });

    it('falls back to the name when VERSION_ID is missing', () => {
      expect(osSupportedRule.evaluate(lin({ version: null, name: 'Ubuntu 22.04.4 LTS' }))).toEqual([]);
      const f = only(osSupportedRule.evaluate(lin({ version: null, name: 'Ubuntu 14.04.6 LTS' })));
      expect(f).toMatchObject({ result: 'fail', evidence: { versionSource: 'name', parsedVersion: '14.4.6' } });
    });

    it('is unknown for a distribution outside the matrix', () => {
      const f = only(osSupportedRule.evaluate(lin({ distributionId: 'arch', version: null, name: 'Arch Linux' })));
      expect(f).toMatchObject({ result: 'unknown', severity: 'warning', evidence: { distributionId: 'arch' } });
      expectWellFormed(f);
    });

    it('is unknown when the distribution id is missing', () => {
      expect(only(osSupportedRule.evaluate(lin({ distributionId: null }))).result).toBe('unknown');
    });

    it('is unknown when no version can be read for a known distribution', () => {
      const f = only(osSupportedRule.evaluate(lin({ distributionId: 'debian', version: null, name: 'Debian GNU/Linux trixie/sid' })));
      expect(f.result).toBe('unknown');
    });
  });
});
