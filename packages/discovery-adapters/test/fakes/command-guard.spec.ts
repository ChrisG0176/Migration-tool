import {
  classifyPowerShell,
  classifyShell,
  decodeEncodedCommand,
  decodePowerShellCommandLine,
  splitShellCommands,
} from './command-guard';

const enc = (script: string) => Buffer.from(script, 'utf16le').toString('base64');

describe('classifyPowerShell', () => {
  it.each([
    'Get-VM | ConvertTo-Json -Depth 5',
    '$PSVersionTable.PSVersion.ToString() | ConvertTo-Json',
    "Compare-VM -Path 'C:\\vm.vmcx' -DestinationHost hv02 | Select-Object -ExpandProperty Incompatibilities",
    "Get-VMHardDiskDrive -VMName x | Where-Object { $_.Path -like '*.vhdx' } | ForEach-Object { Test-Path $_.Path }",
    "(Get-VM | Measure-Object).Count",
    "$x = [math]::Round(1.5); [System.Net.Dns]::GetHostEntry('').HostName",
    "Get-VMSwitch | Select-Object @{N='Locale';E={'en-US'}} | ConvertTo-Json",
    "[PSCustomObject]@{\n  Format             = [System.IO.Path]::GetExtension($p)\n  Copy = 1\n} | ConvertTo-Json",
    "Get-Item x -ErrorAction SilentlyContinue 2>$null",
    "if ($a -gt 3) { 'x' | Write-Output }",
    "'{}' | Write-Output; return",
    'Get-Item "C:\\a>b" | ConvertTo-Json',
    'Confirm-SecureBootUEFI',
    '# Remove-VM appears only in a comment\nGet-VM',
    "Get-VM | Sort-Object Name | Group-Object State | Out-String",
  ])('accepts read-only script: %s', (script) => {
    expect(classifyPowerShell(script)).toEqual({ readOnly: true, violations: [] });
  });

  it.each([
    ['Remove-VM -Name x', "destructive cmdlet 'Remove-VM'"],
    ['Stop-Computer -Force', "destructive cmdlet 'Stop-Computer'"],
    ['Clear-Disk -Number 1', "destructive cmdlet 'Clear-Disk'"],
    ['Format-Volume -DriveLetter E', "destructive cmdlet 'Format-Volume'"],
    ['Checkpoint-VM -Name x', "destructive cmdlet 'Checkpoint-VM'"],
    ['Invoke-Command -ScriptBlock { 1 }', "destructive cmdlet 'Invoke-Command'"],
    ['Write-EventLog -LogName App', "cmdlet 'Write-EventLog' is not on the read-only allow-list"],
    ['Get-VM | Out-File C:\\x.txt', "destructive cmdlet 'Out-File'"],
    ['del C:\\x', "state-changing alias/executable 'del'"],
    ['Get-VM; bcdedit /set testsigning on', "state-changing alias/executable 'bcdedit'"],
    ['Get-VM > C:\\x.txt', "output redirection to 'C:\\x.txt'"],
    ["Get-Item x 2>C:\\err.txt", "output redirection to 'C:\\err.txt'"],
  ])('rejects %s', (script, reason) => {
    const r = classifyPowerShell(script);
    expect(r.readOnly).toBe(false);
    expect(r.violations).toContain(reason);
  });

  it('honours per-host extraReadOnly', () => {
    expect(classifyPowerShell('Find-Thing -X 1').readOnly).toBe(false);
    expect(classifyPowerShell('Find-Thing -X 1', ['Find-Thing']).readOnly).toBe(true);
  });
});

describe('classifyShell', () => {
  it.each([
    'cat /etc/os-release',
    'lscpu; cat /proc/meminfo',
    'lsblk -J -b -o NAME,SIZE,TYPE,MOUNTPOINT',
    'findmnt -J',
    'sudo -n lvs --reportformat json',
    'ip -j addr',
    'test -d /sys/firmware/efi && echo uefi || echo bios',
    'systemctl list-units --type=service --output=json',
    'systemctl list-unit-files --state=enabled',
    'systemctl status sshd',
    "lsmod | grep -E 'hv_(vmbus|storvsc|netvsc)'",
    'fdisk -l /dev/sda',
    'parted -s /dev/sda print',
    'hostname -f',
    'ls /dev/disk/by-id 2>/dev/null',
    'df -PT 2>&1',
    'grep "a > b" /etc/hosts',
    "awk '$3 > 0 {print $1}' /proc/partitions",
    'uname -a; hostname -f; ip addr show 2>/dev/null | grep "inet " | grep -v 127.0.0.1 | head -1 | awk \'{print $2}\' | cut -d/ -f1',
    'sudo -n dmidecode -t system',
  ])('accepts read-only command: %s', (cmd) => {
    expect(classifyShell(cmd)).toEqual({ readOnly: true, violations: [] });
  });

  it.each([
    'rm -rf /',
    'dd if=/dev/sda of=/mnt/x.img',
    'mkfs -t xfs /dev/sdc',
    'shutdown -r +1',
    'reboot',
    'poweroff',
    'systemctl stop sshd',
    'systemctl disable sshd',
    'sudo systemctl mask --now nginx',
    'killall java',
    'chmod 777 /etc/shadow',
    'echo x >> /etc/hosts',
    'cat x | tee /etc/motd',
    'FOO=1 rm /tmp/x',
    'nohup reboot',
    'mdadm --stop /dev/md0',
    'sysctl -w vm.swappiness=1',
    'iptables -F',
    'crontab -r',
    'eval "$X"',
  ])('rejects %s', (cmd) => {
    const r = classifyShell(cmd);
    expect(r.readOnly).toBe(false);
    expect(r.violations.length).toBeGreaterThan(0);
  });

  it('splits compound commands, subshells and backticks', () => {
    expect(splitShellCommands('a; b && c || d | e\nf $(g) `h`')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });

  it('honours per-host extraReadOnly prefixes', () => {
    expect(classifyShell('systemctl restart pwt-agent').readOnly).toBe(false);
    expect(classifyShell('systemctl restart pwt-agent', ['systemctl restart pwt-agent']).readOnly).toBe(true);
  });
});

describe('-EncodedCommand handling (M1-01: the real WinRmClient encodes every script)', () => {
  it('decodes strictly and fails closed on non-canonical payloads', () => {
    expect(decodeEncodedCommand(enc('Get-VM | ConvertTo-Json'))).toBe('Get-VM | ConvertTo-Json');
    expect(decodeEncodedCommand(enc('Get-VM -Name \'Ü-web01\''))).toBe("Get-VM -Name 'Ü-web01'");
    for (const bad of ['', 'QQ==', 'QQ=', 'not*base64', 'QUJD']) expect(decodeEncodedCommand(bad)).toBeUndefined();
  });

  it.each([
    ['powershell.exe -NoProfile -NonInteractive -EncodedCommand <B64>', 'Get-VM'],
    ['-NoProfile -NonInteractive -EncodedCommand <B64>', 'Get-VM'],
    ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -enc <B64>', 'Get-VM'],
    ['pwsh -e <B64>', 'Get-VM'],
    ['PowerShell.EXE /EncodedCommand <B64>', 'Get-VM'],
  ])('decodes the command line %s', (line, script) => {
    expect(decodePowerShellCommandLine(line.replace('<B64>', enc(script)))).toBe(script);
  });

  it.each(['Get-VM', 'Get-VM -e x', `powershell.exe -EncodedCommand ${enc('Get-VM')} -NoExit`, 'powershell.exe -File x.ps1'])(
    'leaves %s alone (not an encoded command line)',
    (text) => expect(decodePowerShellCommandLine(text)).toBeUndefined(),
  );

  it.each([
    [`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${enc('Remove-VM -Name web01 -Force')}`, "in -EncodedCommand: destructive cmdlet 'Remove-VM'"],
    [`-NoProfile -EncodedCommand ${enc('Remove-VM -Name web01 -Force')}`, "in -EncodedCommand: destructive cmdlet 'Remove-VM'"],
    [`Get-Date; pwsh -enc ${enc('Stop-Computer -Force')}`, "in -EncodedCommand: destructive cmdlet 'Stop-Computer'"],
    [`pwsh -NoProfile -enc '${enc('Remove-VM web01')}'`, "in -EncodedCommand: destructive cmdlet 'Remove-VM'"], // single-quoted payload
    [`powershell -e ${enc(`powershell -e ${enc('Format-Volume -DriveLetter D')}`)}`, "in -EncodedCommand: in -EncodedCommand: destructive cmdlet 'Format-Volume'"],
  ])('classifyPowerShell decodes and rejects %s', (script, reason) => {
    const r = classifyPowerShell(script);
    expect(r.readOnly).toBe(false);
    expect(r.violations).toContain(reason);
  });

  it('classifyPowerShell accepts an encoded read-only script and rejects an undecodable one', () => {
    expect(classifyPowerShell(`powershell.exe -NoProfile -EncodedCommand ${enc('Get-VM | ConvertTo-Json')}`)).toEqual({ readOnly: true, violations: [] });
    expect(classifyPowerShell('powershell.exe -EncodedCommand not*base64').violations[0]).toMatch(/undecodable -EncodedCommand payload/);
  });

  it('classifyShell (SSH to a Windows OpenSSH server) decodes and rejects an encoded write', () => {
    const r = classifyShell(`powershell.exe -NoProfile -EncodedCommand ${enc('Remove-Item C:\\data -Recurse')}`);
    expect(r.readOnly).toBe(false);
    expect(r.violations).toContain("in -EncodedCommand: destructive cmdlet 'Remove-Item'");
    expect(classifyShell(`pwsh -enc ${enc('Get-Disk | ConvertTo-Json')}`)).toEqual({ readOnly: true, violations: [] });
  });
});
