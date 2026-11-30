/**
 * Compatibility check between the fake's shell interpreter / read-only guard and the REAL batch
 * format of LinuxInventoryAdapter (pb/pe marker functions, one section per line). If the adapter
 * changes its batching, this spec shows whether phase B tests can still script hosts per command.
 * All output is SYNTHETIC.
 */
import { buildLinuxBatch, LINUX_PROBE_SECTIONS, LINUX_SYSTEM_SECTIONS, parseLinuxBatchOutput } from '../../src/adapters/linux-inventory.adapter';
import { classifyShell, fakePhysicalHost, linuxBaselineFixtures } from './index';

describe('fake vs LinuxInventoryAdapter batch format', () => {
  it('the fake read-only guard accepts the adapter batches', () => {
    expect(classifyShell(buildLinuxBatch(LINUX_PROBE_SECTIONS))).toEqual({ readOnly: true, violations: [] });
    expect(classifyShell(buildLinuxBatch(LINUX_SYSTEM_SECTIONS))).toEqual({ readOnly: true, violations: [] });
  });

  it('a fakePhysicalHost answers the probe batch per command; the adapter parser reads every section', () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx01', ...linuxBaselineFixtures() });
    const r = host.execute(buildLinuxBatch(LINUX_PROBE_SECTIONS));
    const sections = parseLinuxBatchOutput(r.stdout, r.stderr);
    expect(sections.get('uname')).toMatchObject({ stdout: 'Linux\n5.14.0-427.13.1.el9_4.x86_64\nx86_64', rc: 0 });
    expect(sections.get('id')).toMatchObject({ stdout: '1001\nsvc-inventory', rc: 0 });
    expect(sections.get('hostname')).toMatchObject({ stdout: 'srv-lnx01.lab.test', rc: 0 });
    expect(sections.get('os_release')?.stdout).toContain('ID="rhel"');
    expect(host.unmatchedStatements).toEqual([]);
  });

  it('the system batch runs end to end: simple sections from fixtures, compound ones via the unmatched policy', () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx01', ...linuxBaselineFixtures() })
      .fixture(/^if \[ -d \/sys\/firmware\/efi \]/, 'uefi\n');
    const r = host.execute(buildLinuxBatch(LINUX_SYSTEM_SECTIONS));
    const sections = parseLinuxBatchOutput(r.stdout, r.stderr);
    expect([...sections.keys()].sort()).toEqual(LINUX_SYSTEM_SECTIONS.map((s) => s.id).sort());
    for (const s of sections.values()) expect(s.rc).not.toBeNull(); // every end marker arrived
    expect(sections.get('meminfo')?.stdout).toContain('MemTotal:');
    expect(sections.get('efi')).toMatchObject({ stdout: 'uefi', rc: 0 });
    expect(sections.get('sb_mokutil')).toMatchObject({ stdout: 'SecureBoot enabled', rc: 0 });
  });
});
