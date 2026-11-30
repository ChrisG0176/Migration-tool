/**
 * M2 read-only classification: Linux / Windows physical inventory commands and `sudo -n`
 * (IMPLEMENTATION_PLAN.md §4b, ADR-009). Commands are SYNTHETIC but use real syntax.
 */
import { classifyPowerShell, classifyShell, classifySudo, SUDO_READ_ONLY_ALLOW_LIST, stripRedirections } from './command-guard';

const enc = (script: string) => Buffer.from(script, 'utf16le').toString('base64');

describe('classifyShell: Linux inventory commands (§4b) are read-only', () => {
  it.each([
    'uname -s',
    'uname -r; uname -m',
    'cat /etc/os-release',
    'cat /proc/meminfo /proc/cpuinfo',
    'cat /proc/mdstat',
    'cat /sys/class/dmi/id/product_name 2>/dev/null',
    'cat /sys/firmware/efi/fw_platform_size',
    'lsblk -J -b -O',
    'lsblk -J -b -o NAME,KNAME,TYPE,SIZE,ROTA,TRAN,SERIAL,WWN,MODEL,PTTYPE,PTUUID,FSTYPE,MOUNTPOINT,PKNAME',
    'findmnt -J -b',
    'df -PTk',
    'lscpu -J',
    'ip -j addr show',
    'ip -j link',
    'ip -j route',
    'hostname',
    'hostname -f',
    'id -u',
    'id -un',
    'uptime -s',
    'systemctl list-units --type=service --all --no-pager --plain --no-legend',
    'systemctl list-units --type=service --output=json',
    'lsmod',
    'modinfo -F filename hv_vmbus hv_storvsc hv_netvsc',
    'lspci -mm -nn',
    'mokutil --sb-state',
    'systemd-detect-virt',
    'systemd-detect-virt || true',
    'realm list',
    'test -d /sys/firmware/efi && echo uefi || echo bios',
    '[ -d /sys/firmware/efi ] && echo uefi',
    'ls /sys/block',
    'ls -1 /dev/disk/by-id 2>/dev/null',
    'cryptsetup status luks-0a1b',
    'mdadm --detail /dev/md0',
    'LC_ALL=C lsblk -J',
    'export LC_ALL=C; echo "@@PWT:os@@"; cat /etc/os-release; echo "@@PWT:rc=$?@@"',
    "printf '%s\\n' '@@PWT:disks@@'; lsblk -J -b 2>&1",
    'command -v dmidecode',
    'env LC_ALL=C lscpu',
    'timeout 10 lsblk -J',
  ])('accepts %s', (cmd) => {
    expect(classifyShell(cmd)).toEqual({ readOnly: true, violations: [] });
  });

  it.each([
    ['mokutil --import key.der', /Secure Boot/],
    ['mokutil --disable-validation', /Secure Boot/],
    ['realm join lab.test', /domain membership/],
    ['realm leave', /domain membership/],
    ['cryptsetup luksClose luks-0a1b', /storage state/],
    ['cryptsetup open /dev/sdb1 x', /storage state/],
    ['hostname 2>/dev/null newname', /hostname/],
    ['nohup reboot', /powers off/],
    ['env X=1 shutdown -h now', /powers off/],
  ])('rejects %s', (cmd, reason) => {
    const r = classifyShell(cmd);
    expect(r.readOnly).toBe(false);
    expect(r.violations.join(' | ')).toMatch(reason);
  });

  it('a redirection target in the middle no longer looks like a hostname argument', () => {
    expect(classifyShell('hostname 2>/dev/null')).toEqual({ readOnly: true, violations: [] });
    expect(stripRedirections('lsblk -J 2>/dev/null >&2 < /dev/null')).toBe('lsblk -J');
  });
});

describe('sudo: only `sudo -n` + an allow-listed read-only command', () => {
  it('the allow-list is exactly the §4b one', () => {
    expect(SUDO_READ_ONLY_ALLOW_LIST.map((a) => a.name)).toEqual(['dmidecode', 'lvs', 'vgs', 'pvs', 'mdadm --detail', 'cryptsetup status']);
  });

  it.each([
    'sudo -n dmidecode',
    'sudo -n dmidecode -t system',
    'sudo -n dmidecode -s system-serial-number 2>/dev/null',
    'sudo -n -- dmidecode -t 1',
    'sudo -n lvs --reportformat json --units b',
    'sudo -n vgs --reportformat json',
    'sudo -n pvs --reportformat json -o +pv_uuid',
    'sudo -n mdadm --detail /dev/md0',
    'sudo -n mdadm --detail --scan',
    'sudo -n cryptsetup status luks-0a1b',
    'sudo -n cryptsetup status luks-0a1b 2>&1',
    'LC_ALL=C sudo -n lvs --reportformat json',
    'echo "@@dmi@@"; sudo -n dmidecode -t 1 2>&1 || echo "@@rc=$?@@"',
  ])('accepts %s', (cmd) => {
    expect(classifyShell(cmd)).toEqual({ readOnly: true, violations: [] });
  });

  it.each([
    ['sudo dmidecode', /without exactly '-n'/],
    ['sudo -S dmidecode', /without exactly '-n'/],
    ['sudo -u root -n dmidecode', /without exactly '-n'/],
    ['echo pw | sudo -S -n dmidecode', /without exactly '-n'/],
    ['sudo -n cat /etc/shadow', /not on the sudo read-only allow-list/],
    ['sudo -n lsblk -J', /not on the sudo read-only allow-list/],
    ['sudo -n true', /not on the sudo read-only allow-list/],
    ['sudo -n bash -c "dmidecode"', /not on the sudo read-only allow-list/],
    ['sudo -n dmidecode --dump-bin /tmp/x', /not on the sudo read-only allow-list/],
    ['sudo -n lvremove -f vg0/data', /not on the sudo read-only allow-list/],
    ['sudo -n mdadm --detail /dev/md0 --stop', /changes software RAID/],
    ['sudo -n cryptsetup luksOpen /dev/sdb1 x', /not on the sudo read-only allow-list/],
    ['sudo -n cryptsetup status a b', /not on the sudo read-only allow-list/],
    ['nohup sudo -n reboot', /not on the sudo read-only allow-list/],
    ['timeout 5 sudo dmidecode', /without exactly '-n'/],
    ['doas dmidecode', /'doas' is not allowed/],
    ['lsblk -J; sudo -n systemctl stop sshd', /not on the sudo read-only allow-list/],
  ])('treats %s as a write', (cmd, reason) => {
    const r = classifyShell(cmd);
    expect(r.readOnly).toBe(false);
    expect(r.violations.join(' | ')).toMatch(reason);
  });

  it('classifySudo returns undefined for commands without sudo', () => {
    expect(classifySudo('lsblk -J')).toBeUndefined();
    expect(classifySudo('sudo -n lvs')).toBeNull();
  });
});

describe('classifyPowerShell: Windows inventory cmdlets (§4b) are read-only', () => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$os = Get-CimInstance -ClassName Win32_OperatingSystem',
    '$cs = Get-CimInstance Win32_ComputerSystem',
    '$bios = Get-CimInstance Win32_BIOS',
    '$disks = Get-Disk | Select-Object Number, FriendlyName, SerialNumber, Size, PartitionStyle, IsBoot, IsSystem, BusType',
    '$parts = Get-Partition | Select-Object DiskNumber, PartitionNumber, Size, Type, GptType, DriveLetter',
    '$vols = Get-Volume | Select-Object DriveLetter, FileSystem, Size, SizeRemaining',
    '$bl = Get-BitLockerVolume -ErrorAction SilentlyContinue | Select-Object MountPoint, ProtectionStatus, VolumeStatus',
    '$tpm = Get-Tpm -ErrorAction SilentlyContinue',
    'try { $sb = Confirm-SecureBootUEFI } catch { $sb = $null }',
    '$fw = $env:firmware_type',
    '$feat = Get-WindowsFeature -ErrorAction SilentlyContinue | Where-Object { $_.Installed } | Select-Object Name',
    '$nics = Get-NetAdapter | Select-Object Name, InterfaceDescription, MacAddress, LinkSpeed, Status',
    '$ips = Get-NetIPAddress | Select-Object InterfaceAlias, IPAddress, PrefixLength, AddressFamily',
    '$routes = Get-NetRoute -DestinationPrefix 0.0.0.0/0 -ErrorAction SilentlyContinue',
    '$dns = Get-DnsClientServerAddress | Select-Object InterfaceAlias, ServerAddresses',
    '$svc = Get-Service | Select-Object Name, Status, StartType',
    "$cpu = (Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue",
    '$id = [Security.Principal.WindowsIdentity]::GetCurrent()',
    '$elevated = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    '$dyn = Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_Disk',
    "[pscustomobject]@{ os = $os; cs = $cs; elevated = $elevated; fw = $fw } | ConvertTo-Json -Depth 6 -Compress",
  ].join('\n');

  it('accepts a full synthetic inventory script, plain and -EncodedCommand', () => {
    expect(classifyPowerShell(script)).toEqual({ readOnly: true, violations: [] });
    expect(classifyPowerShell(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${enc(script)}`)).toEqual({ readOnly: true, violations: [] });
  });

  it.each([
    ['Suspend-BitLocker -MountPoint C: -RebootCount 1', "destructive cmdlet 'Suspend-BitLocker'"],
    ['Disable-BitLocker -MountPoint C:', "destructive cmdlet 'Disable-BitLocker'"],
    ['Clear-Tpm', "destructive cmdlet 'Clear-Tpm'"],
    ['Initialize-Disk -Number 2', "destructive cmdlet 'Initialize-Disk'"],
    ['Set-Disk -Number 1 -IsOffline $true', "destructive cmdlet 'Set-Disk'"],
    ['Set-StrictMode -Version Latest', "destructive cmdlet 'Set-StrictMode'"],
    ['New-Partition -DiskNumber 1 -UseMaximumSize', "destructive cmdlet 'New-Partition'"],
    ['New-Object PSObject', "destructive cmdlet 'New-Object'"],
    ['Remove-Partition -DiskNumber 1 -PartitionNumber 2', "destructive cmdlet 'Remove-Partition'"],
    ['Stop-Service W32Time', "destructive cmdlet 'Stop-Service'"],
    ['Restart-Computer -Force', "destructive cmdlet 'Restart-Computer'"],
    ['Enable-WindowsOptionalFeature -Online -FeatureName x', "destructive cmdlet 'Enable-WindowsOptionalFeature'"],
    ['Format-Volume -DriveLetter E', "destructive cmdlet 'Format-Volume'"],
    ['Invoke-Expression $cmd', "destructive cmdlet 'Invoke-Expression'"],
    ['Get-CimInstance Win32_OperatingSystem | Invoke-CimMethod -MethodName Reboot', "destructive cmdlet 'Invoke-CimMethod'"],
    ['(Get-CimInstance Win32_OperatingSystem).Reboot()', "state-changing call '.Reboot('"],
    ['manage-bde -off C:', "state-changing alias/executable 'manage-bde'"],
  ])('rejects %s', (s, reason) => {
    const r = classifyPowerShell(s);
    expect(r.readOnly).toBe(false);
    expect(r.violations).toContain(reason);
  });
});
