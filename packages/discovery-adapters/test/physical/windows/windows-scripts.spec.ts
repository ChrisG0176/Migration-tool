/**
 * M2-01: static checks on the Windows inventory script set — read-only (ADR-009), id-tagged,
 * JSON-only output, and short enough for the WinRM cmd shell once -EncodedCommand'ed.
 */
import {
  WINDOWS_INVENTORY_SCRIPTS,
  WINDOWS_INVENTORY_SCRIPT_ORDER,
  WINDOWS_INVENTORY_SCRIPT_VERSION,
  assertWindowsInventoryReadOnly,
  detectVirtualPlatform,
} from '../../../src/adapters/windows-inventory.adapter';
import { powerShellCommandLineLength, WINRM_MAX_COMMAND_LINE } from '../../../src/winrm/winrm-client';
import { classifyPowerShell } from '../../fakes';

const ALL = Object.values(WINDOWS_INVENTORY_SCRIPTS);
const EACH = ALL.map((s) => [s.id, s.text] as const);

/** Script text without comments and single-quoted string contents (what PowerShell would execute as code). */
function code(text: string): string {
  return text.replace(/<#[\s\S]*?#>/g, ' ').replace(/(^|\s)#[^\n]*/g, '$1').replace(/'(?:[^']|'')*'/g, "''");
}

describe('Windows inventory scripts', () => {
  it('have the agreed version tag and a fixed order covering every script', () => {
    expect(WINDOWS_INVENTORY_SCRIPT_VERSION).toBe('windows-inventory/2026-11-19.1');
    expect([...WINDOWS_INVENTORY_SCRIPT_ORDER]).toEqual(['os', 'firmware', 'disks', 'volumes', 'network', 'services', 'platform']);
    expect(Object.keys(WINDOWS_INVENTORY_SCRIPTS).sort()).toEqual([...WINDOWS_INVENTORY_SCRIPT_ORDER].sort());
  });

  it.each(EACH)('%s: tagged with its pwt-script-id', (id, text) => {
    expect(text.split('\n')[0]).toBe(`# pwt-script-id: ${id}`);
  });

  it('script ids are unique', () => {
    expect(new Set(ALL.map((s) => s.id)).size).toBe(ALL.length);
  });

  it('helper functions are Pwt-prefixed (aliases win over functions in PowerShell)', () => {
    for (const s of ALL) for (const m of s.text.matchAll(/\bfunction\s+([\w-]+)/gi)) expect(m[1]).toMatch(/^Pwt[A-Z]/);
  });

  it.each(EACH)('%s: prints exactly one compressed JSON document', (_id, text) => {
    expect(text.match(/ConvertTo-Json\b[^\n]*-Compress/g)).toHaveLength(1);
    expect(text).not.toMatch(/Write-Host|Out-File|Export-|Format-/);
  });

  it.each(EACH)('%s: contains no state-changing verb and no Invoke-Expression', (_id, text) => {
    const c = code(text);
    for (const verb of ['Set', 'Remove', 'Stop', 'Restart', 'New', 'Enable', 'Disable', 'Format', 'Clear', 'Initialize', 'Start', 'Install', 'Uninstall', 'Add', 'Update', 'Suspend', 'Resume', 'Mount', 'Dismount', 'Resize', 'Reset']) {
      expect(c).not.toMatch(new RegExp(`(?<![\\w$.:\\\\/-])${verb}-[A-Za-z]`, 'i'));
    }
    expect(c).not.toMatch(/Invoke-|\biex\b|\bInvoke-Expression\b/i);
    expect(c).not.toMatch(/\b(diskpart|manage-bde|bcdedit|netsh|reg|sc|wmic|net)(\.exe)?\s/i);
    expect(c).not.toMatch(/\.(Delete|Kill|Stop|Start|Shutdown|Reboot|Put|InvokeMethod|Change\w*|Set\w*)\s*\(/);
    expect(c).not.toMatch(/Invoke-CimMethod|Invoke-WmiMethod/i);
  });

  it.each(EACH)('%s: passes the adapter read-only allow-list', (_id, text) => {
    expect(() => assertWindowsInventoryReadOnly(text)).not.toThrow();
  });

  it.each(EACH)('%s: passes the fake source host classifier (ADR-009 §5)', (_id, text) => {
    expect(classifyPowerShell(text)).toEqual({ readOnly: true, violations: [] });
  });

  it.each(EACH)('%s: fits the cmd.exe command line when encoded', (_id, text) => {
    expect(powerShellCommandLineLength(text)).toBeLessThanOrEqual(WINRM_MAX_COMMAND_LINE);
  });

  it('wraps every collection cmdlet in try/catch (one failing cmdlet → a warning, not a failed run)', () => {
    for (const s of ALL) {
      const lines = code(s.text).split('\n').slice(1);
      for (const line of lines) {
        if (/^(function |\$ErrorActionPreference|\$r\.Warnings|ConvertTo-Json|if\(\$PSVersionTable|\$r=\[ordered\])/.test(line)) continue;
        if (/\b(Get-CimInstance|Get-Disk|Get-Partition|Get-Volume|Get-BitLockerVolume|Get-Tpm|Confirm-SecureBootUEFI|Get-NetAdapter|Get-NetIPAddress|Get-DnsClientServerAddress|Get-WindowsFeature|Get-ItemProperty)\b/.test(line)) {
          expect(line).toMatch(/try\{|\}catch\{/);
        }
      }
    }
  });

  it('uses only the documented read-only cmdlets', () => {
    const cmdlets = new Set<string>();
    for (const s of ALL) for (const m of code(s.text).matchAll(/(?<![\w$.:\\/-])([A-Z][A-Za-z]+)-([A-Z][A-Za-z0-9]*)\b/g)) cmdlets.add(`${m[1]}-${m[2]}`);
    expect([...cmdlets].sort()).toEqual([
      'Confirm-SecureBootUEFI', 'ConvertTo-Json', 'ForEach-Object', 'Get-BitLockerVolume', 'Get-CimInstance', 'Get-Date',
      'Get-Disk', 'Get-DnsClientServerAddress', 'Get-ItemProperty', 'Get-NetAdapter', 'Get-NetIPAddress', 'Get-Partition',
      'Get-Tpm', 'Get-Volume', 'Get-WindowsFeature', 'Where-Object',
    ]);
  });

  it('PowerShell < 3 (no ConvertTo-Json) answers with a hand-built JSON line instead of failing', () => {
    expect(WINDOWS_INVENTORY_SCRIPTS.os.text).toMatch(/if\(\$PSVersionTable\.PSVersion\.Major -lt 3\)\{'\{"Script":"windows\.os","Legacy":true/);
  });
});

describe('assertWindowsInventoryReadOnly', () => {
  it.each([
    'Set-Disk -Number 1 -IsOffline $false',
    'Remove-Partition -DiskNumber 1 -PartitionNumber 2',
    'Get-Service x | Stop-Service',
    'Restart-Computer',
    'New-Item C:\\x',
    'Enable-BitLocker -MountPoint C:',
    'Disable-NetAdapter -Name x',
    'Format-Volume -DriveLetter D',
    'Clear-Disk -Number 1',
    'Initialize-Disk -Number 1',
    "Invoke-Expression 'Get-Disk'",
    "iex 'Get-Disk'",
    '(Get-CimInstance Win32_Service -Filter "Name=\'x\'").StopService()'.replace('StopService', 'Stop'),
    'Invoke-CimMethod -ClassName Win32_Process -MethodName Create',
  ])('rejects %s', (s) => {
    expect(() => assertWindowsInventoryReadOnly(s)).toThrow(/not read-only/);
  });

  it('accepts read-only cmdlets and Confirm-SecureBootUEFI', () => {
    expect(() => assertWindowsInventoryReadOnly("Get-Disk|ForEach-Object{$_.Number};Confirm-SecureBootUEFI;Get-CimInstance Win32_BIOS|ConvertTo-Json -Compress")).not.toThrow();
  });
});

describe('detectVirtualPlatform', () => {
  it.each([
    ['Microsoft Corporation', 'Virtual Machine', [], 'hyperv'],
    ['VMware, Inc.', 'VMware7,1', [], 'vmware'],
    ['QEMU', 'Standard PC (Q35 + ICH9, 2009)', [], 'kvm'],
    ['Red Hat', 'KVM', [], 'kvm'],
    ['Xen', 'HVM domU', [], 'xen'],
    ['innotek GmbH', 'VirtualBox', [], 'virtualbox'],
    ['Dell Inc.', 'PowerEdge R740', [], null],
    ['Microsoft Corporation', 'Surface Pro 9', [], null],
  ] as const)('%s / %s → %s', (m, mo, extra, platform) => {
    expect(detectVirtualPlatform(m, mo, [...extra])).toEqual({ isVirtual: platform !== null, virtualPlatform: platform });
  });

  it('unknown hardware identity → null, not false', () => {
    expect(detectVirtualPlatform(null, null)).toEqual({ isVirtual: null, virtualPlatform: null });
  });
});
