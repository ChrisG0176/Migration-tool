import { evaluatePhysical, PHYSICAL_RULES, physicalRulesVersion } from '../../src';
import { bootDisk, disk, GIB, TIB, ubuntu2204, volume, warning, windowsServer2022 } from './helpers';

describe('physical rule registry', () => {
  it('registers the 10 M2-04 rules with unique ids', () => {
    const ids = PHYSICAL_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(10);
    expect([...ids].sort()).toEqual([
      'physical.already-virtual',
      'physical.boot.gen1-ide-limit',
      'physical.disk.dynamic',
      'physical.disk.mbr-over-2tib',
      'physical.disk.san-boot',
      'physical.inventory.incomplete',
      'physical.linux.hv-drivers',
      'physical.os.supported',
      'physical.raid.software',
      'physical.volume.encrypted',
    ]);
    expect(PHYSICAL_RULES.every((r) => r.appliesTo === 'physical' && r.version === 1)).toBe(true);
    expect(physicalRulesVersion()).toContain('physical.disk.dynamic@1');
  });

  it('finds nothing on a clean UEFI Windows Server 2022', () => {
    expect(evaluatePhysical(windowsServer2022())).toEqual([]);
  });

  it('finds nothing on a clean BIOS Ubuntu 22.04', () => {
    expect(evaluatePhysical(ubuntu2204())).toEqual([]);
  });

  it('is deterministic: the same inventory gives the same findings', () => {
    const inv = windowsServer2022({ volumes: [volume({ encryption: 'bitlocker' })] });
    expect(evaluatePhysical(inv)).toEqual(evaluatePhysical(inv));
  });

  it('reports the expected blockers and warnings on a worst-case Windows inventory', () => {
    const base = windowsServer2022();
    const inv = windowsServer2022({
      os: { ...base.os, name: 'Microsoft Windows Server 2008 R2 Standard', version: '6.1.7601' },
      hardware: { ...base.hardware, isVirtual: true, virtualPlatform: 'hyperv' },
      firmware: { bootMode: 'bios', secureBootEnabled: false, tpmPresent: true, tpmVersion: '1.2' },
      disks: [
        bootDisk({ isRemote: true, busType: 'iSCSI', sizeBytes: 3 * TIB, partitionStyle: 'mbr' }),
        disk({ isDynamic: true, sizeBytes: 100 * GIB }),
      ],
      volumes: [volume({ encryption: 'bitlocker' })],
      softwareRaid: [{ name: 'vol-mirror', level: 'mirror', state: 'healthy', memberDevices: ['disk:serial:DATA01'] }],
      warnings: [warning({ section: 'tpm' })],
    });
    const out = evaluatePhysical(inv);
    const blockers = out.filter((f) => f.severity === 'blocker');
    expect(blockers.map((f) => f.ruleId)).toEqual([
      'physical.boot.gen1-ide-limit',
      'physical.disk.dynamic',
      'physical.disk.san-boot',
      'physical.os.supported',
    ]);
    expect(blockers.every((f) => f.result === 'fail')).toBe(true);
    expect(out.filter((f) => f.severity === 'warning').map((f) => f.ruleId)).toEqual([
      'physical.already-virtual',
      'physical.disk.mbr-over-2tib',
      'physical.inventory.incomplete',
      'physical.raid.software',
      'physical.volume.encrypted',
    ]);
  });

  it('reports the hv-drivers and OS blockers on a worst-case Linux inventory', () => {
    const base = ubuntu2204();
    const inv = ubuntu2204({
      os: { ...base.os, distributionId: 'centos', version: '6.10', name: 'CentOS release 6.10' },
      hypervGuestSupport: { modulesLoaded: [], modulesAvailable: [] },
      volumes: [volume({ id: '/dev/mapper/luks-root', driveLetter: null, mountPoints: ['/'], encryption: 'luks' })],
    });
    const out = evaluatePhysical(inv);
    expect(out.filter((f) => f.severity === 'blocker').map((f) => f.ruleId)).toEqual(['physical.linux.hv-drivers', 'physical.os.supported']);
    expect(out.filter((f) => f.severity === 'warning').map((f) => f.ruleId)).toEqual(['physical.volume.encrypted']);
  });
});
