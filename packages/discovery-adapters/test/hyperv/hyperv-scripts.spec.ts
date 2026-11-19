/**
 * M1-02: static checks on the Hyper-V discovery script set — read-only (ADR-009), id-tagged,
 * JSON-only output, and short enough for the WinRM cmd shell once -EncodedCommand'ed.
 */
import {
  HYPERV_DISCOVERY_SCRIPT_ORDER,
  HYPERV_SCRIPTS,
  HYPERV_SCRIPT_VERSION,
  assertReadOnlyScript,
  parseKvpItem,
  summarizeStderr,
} from '../../src/adapters/hyperv.adapter';
import { powerShellCommandLineLength, WINRM_MAX_COMMAND_LINE } from '../../src/winrm/winrm-client';
import { classifyPowerShell } from '../fakes';

const ALL = Object.values(HYPERV_SCRIPTS);

describe('Hyper-V discovery scripts', () => {
  it('have a version tag and a fixed order that covers every discovery script', () => {
    expect(HYPERV_SCRIPT_VERSION).toMatch(/^hyperv-discovery\/\d{4}-\d{2}-\d{2}\.\d+$/);
    expect([...HYPERV_DISCOVERY_SCRIPT_ORDER]).toEqual(['host', 'storage', 'switches', 'vms', 'firmware', 'disks', 'nics', 'guest']);
  });

  it.each(ALL.map((s) => [s.id, s.text]))('%s: tagged with its pwt-script-id', (id, text) => {
    expect(text.split('\n')[0]).toBe(`# pwt-script-id: ${id}`);
  });

  it('script ids are unique', () => {
    expect(new Set(ALL.map((s) => s.id)).size).toBe(ALL.length);
  });

  it('helper functions are Pwt-prefixed (PowerShell aliases win over functions: `pS` would run Get-Process via `ps`)', () => {
    for (const s of ALL) {
      for (const m of s.text.matchAll(/\bfunction\s+([\w-]+)/gi)) expect(m[1]).toMatch(/^Pwt[A-Z]/);
    }
  });

  it.each(ALL.map((s) => [s.id, s.text]))('%s: prints exactly one compressed JSON document', (_id, text) => {
    expect(text).toMatch(/ConvertTo-Json\b[^\n]*-Compress/);
    expect(text).not.toMatch(/Write-Host|Format-|Out-File|Export-/);
  });

  it.each(ALL.map((s) => [s.id, s.text]))('%s: passes the production read-only allow-list', (_id, text) => {
    expect(() => assertReadOnlyScript(text)).not.toThrow();
  });

  it.each(ALL.map((s) => [s.id, s.text]))('%s: passes the fake source host classifier (ADR-009 §5)', (_id, text) => {
    expect(classifyPowerShell(text)).toEqual({ readOnly: true, violations: [] });
  });

  it.each(ALL.map((s) => [s.id, s.text]))('%s: fits the cmd.exe command line when encoded', (_id, text) => {
    expect(powerShellCommandLineLength(text)).toBeLessThanOrEqual(WINRM_MAX_COMMAND_LINE);
  });

  it('use only the cmdlets documented in the M1-02 report', () => {
    const cmdlets = new Set<string>();
    for (const s of ALL) {
      const code = s.text.replace(/'(?:[^']|'')*'/g, "''").replace(/(^|\s)#[^\n]*/g, '$1');
      for (const m of code.matchAll(/(?<![\w$.:\\/-])([A-Z][A-Za-z]+)-([A-Z][A-Za-z0-9]*)\b/g)) cmdlets.add(`${m[1]}-${m[2]}`);
    }
    expect([...cmdlets].sort()).toEqual([
      'ConvertTo-Json', 'ForEach-Object', 'Get-CimInstance', 'Get-Cluster', 'Get-ClusterSharedVolume', 'Get-Command',
      'Get-Disk', 'Get-Item', 'Get-Service', 'Get-VHD', 'Get-VM', 'Get-VMBios', 'Get-VMFirmware', 'Get-VMHardDiskDrive',
      'Get-VMHost', 'Get-VMHostNumaNode', 'Get-VMHostSupportedVersion', 'Get-VMMigrationNetwork', 'Get-VMNetworkAdapter',
      'Get-VMNetworkAdapterVlan', 'Get-VMProcessor', 'Get-VMSecurity', 'Get-VMSnapshot', 'Get-VMSwitch', 'Join-Path',
      'Sort-Object', 'Where-Object',
    ]);
  });
});

describe('assertReadOnlyScript', () => {
  it.each([
    'Set-VM -Name x -ProcessorCount 2',
    'Remove-Item C:\\x',
    'Get-VM | Stop-VM',
    "Invoke-Expression 'Get-VM'",
    '(Get-VM x).Stop()',
    'New-VHD -Path x -SizeBytes 1GB',
    'Start-VM x',
  ])('rejects %s', (script) => {
    expect(() => assertReadOnlyScript(script)).toThrow(/not read-only/);
  });

  it('ignores cmdlet-like text in comments and single-quoted strings', () => {
    expect(() => assertReadOnlyScript("# Set-VM is never used\nGet-VM | Where-Object { $_.Notes -eq 'Remove-VM' }")).not.toThrow();
  });
});

describe('summarizeStderr', () => {
  it('extracts the error text from CLIXML and drops script echo lines', () => {
    const clixml =
      '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
      '<S S="Error">Get-VHD : Access is denied._x000D__x000A_</S>' +
      '<S S="Error">At line:5 char:3_x000D__x000A_</S>' +
      '<S S="Error">+ $x=Get-VHD -Path $h.Path_x000D__x000A_</S>' +
      '<S S="Error">    + CategoryInfo          : PermissionDenied_x000D__x000A_</S></Objs>';
    expect(summarizeStderr(clixml)).toBe('Get-VHD : Access is denied.');
  });

  it('handles plain stderr and empty stderr', () => {
    expect(summarizeStderr("Get-VM : The term 'Get-VM' is not recognized\nAt line:1 char:1\n+ Get-VM")).toBe("Get-VM : The term 'Get-VM' is not recognized");
    expect(summarizeStderr('')).toBe('no error output');
  });
});

describe('parseKvpItem', () => {
  it('reads Name and Data and unescapes XML entities', () => {
    const xml =
      '<INSTANCE CLASSNAME="Msvm_KvpExchangeDataItem"><PROPERTY NAME="Caption" PROPAGATED="true" TYPE="string"></PROPERTY>' +
      '<PROPERTY NAME="Data" TYPE="string"><VALUE>Red Hat Enterprise Linux 9.4 (Plow) &amp; more</VALUE></PROPERTY>' +
      '<PROPERTY NAME="Name" TYPE="string"><VALUE>OSName</VALUE></PROPERTY></INSTANCE>';
    expect(parseKvpItem(xml)).toEqual({ name: 'OSName', data: 'Red Hat Enterprise Linux 9.4 (Plow) & more' });
    expect(parseKvpItem('<INSTANCE/>')).toBeNull();
  });
});
