// M2-05: pure sync helpers (run status, summary derivation) and response views (allow-lists, pg strings).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import {
  bootDiskPartitionStyle, hasDynamicDisks, hasLvm, hasSoftwareRaid, runStatusFor, totalDiskGb,
} from '../src/standalone-inventory/standalone-inventory.sync';
import { findingCounts, num, toRunView, toServerDetailView, toServerView } from '../src/standalone-inventory/standalone-inventory.views';
import {
  defaultPhysicalPort, defaultPhysicalAdapterFactory, inventoryAllowLoopback, physicalConnectionStatusFor,
} from '../src/standalone-inventory/standalone-inventory.constants';
import { makeResult, warning } from './helpers/standalone-harness';

describe('physical sync helpers', () => {
  it('runStatusFor: only not-applicable warnings → succeeded; any other reason → partial', () => {
    expect(runStatusFor([])).toBe('succeeded');
    expect(runStatusFor([warning('not-applicable'), warning('not-applicable', 'tpm')])).toBe('succeeded');
    for (const r of ['insufficient-privileges', 'command-missing', 'command-failed'] as const) {
      expect(runStatusFor([warning('not-applicable'), warning(r)])).toBe('partial');
    }
  });

  it('boot disk partition style prefers isBoot, falls back to isSystem, else NULL', () => {
    const r = makeResult('windows');
    expect(bootDiskPartitionStyle(r)).toBe('gpt');
    const mbr = makeResult('windows', { disks: [{ ...r.disks[1], isBoot: false, isSystem: true, partitionStyle: 'mbr' }, { ...r.disks[0], isBoot: false, isSystem: false }] });
    expect(bootDiskPartitionStyle(mbr)).toBe('mbr');
    expect(bootDiskPartitionStyle(makeResult('windows', { disks: [] }))).toBeNull();
  });

  it('LVM / RAID / dynamic disks: true, false or NULL (unknown) — never an invented false', () => {
    expect(hasLvm(makeResult('windows'))).toBe(false);
    expect(hasLvm(makeResult('linux'))).toBe(false);
    expect(hasLvm(makeResult('linux', { lvm: null }))).toBeNull();
    expect(hasSoftwareRaid(makeResult('linux', { softwareRaid: [{ name: '/dev/md0', level: 'raid1', state: 'clean', memberDevices: [] }] }))).toBe(true);
    expect(hasSoftwareRaid(makeResult('linux', { warnings: [warning('not-applicable', 'raid')] }))).toBe(false);
    expect(hasSoftwareRaid(makeResult('linux', { warnings: [warning('insufficient-privileges', 'raid')] }))).toBeNull();
    expect(hasDynamicDisks(makeResult('windows'))).toBe(false);
    expect(totalDiskGb(makeResult('windows'))).toBe(1504);
  });
});

describe('physical views and constants', () => {
  it('num() converts pg DECIMAL strings; views never expose the credential relation', () => {
    expect(num('16.50')).toBe(16.5);
    expect(num(null)).toBeNull();
    expect(num('')).toBeNull();
    expect(num('abc')).toBeNull();
    const row = {
      id: 'i', migrationProjectId: 'p', address: 'a', osFamily: null, credentialId: 'c', credential: { secret: 'x' }, port: null,
      winrmScheme: 'https', verifyCert: true, useSudo: false, totalRamGb: '16.00', totalDiskGb: null, findings: [
        { severity: 'blocker' }, { severity: 'warning' }, { severity: 'warning' },
      ], createdAt: new Date(0), updatedAt: new Date(0),
    } as never;
    const v = toServerView(row);
    expect(v).toMatchObject({ totalRamGb: 16, totalDiskGb: null, effectivePort: null, findingCounts: { blocker: 1, warning: 2, info: 0 }, connectionStatus: 'unknown', ipAddresses: [] });
    expect(JSON.stringify(v)).not.toContain('secret');
    expect('inventory' in v).toBe(false);
    expect(toServerDetailView(row)).toMatchObject({ inventory: null, findings: expect.any(Array) });
    expect(findingCounts(undefined)).toEqual({ blocker: 0, warning: 0, info: 0 });
  });

  it('run view computes durations', () => {
    const v = toRunView({ id: 'r', migrationProjectId: 'p', serverId: 's', trigger: 'manual', status: 'succeeded', queuedAt: new Date(0), startedAt: new Date(1000), finishedAt: new Date(4000) } as never);
    expect(v).toMatchObject({ queueWaitMs: 1000, durationMs: 3000, warnings: [], diskCount: null, errorType: null });
    expect(toRunView({ id: 'r', queuedAt: new Date(0) } as never)).toMatchObject({ queueWaitMs: null, durationMs: null });
  });

  it('error mapping, default ports, loopback flag, production adapter factory', () => {
    expect(physicalConnectionStatusFor('auth')).toBe('auth-failed');
    expect(physicalConnectionStatusFor('timeout')).toBe('timeout');
    expect(physicalConnectionStatusFor('connection')).toBe('unreachable');
    expect(physicalConnectionStatusFor('host-key-mismatch')).toBe('host-key-mismatch');
    expect(physicalConnectionStatusFor('unsupported-os')).toBe('unsupported-os');
    for (const t of ['hyperv-role-missing', 'remote-script', 'parse', 'unknown'] as const) expect(physicalConnectionStatusFor(t)).toBe('error');
    expect(defaultPhysicalPort('linux', 'https')).toBe(22);
    expect(defaultPhysicalPort('windows', 'https')).toBe(5986);
    expect(defaultPhysicalPort('windows', 'http')).toBe(5985);
    expect(inventoryAllowLoopback({})).toBe(false);
    expect(inventoryAllowLoopback({ PWT_MS_INVENTORY_ALLOW_LOOPBACK: 'TRUE' })).toBe(true);
    expect(inventoryAllowLoopback({ PWT_MS_INVENTORY_ALLOW_LOOPBACK: '1' })).toBe(false);
    // The production factory only constructs adapters (no connection is made here).
    const w = defaultPhysicalAdapterFactory.windows({ address: '10.0.0.1', credentials: { username: 'u', password: '' } });
    const l = defaultPhysicalAdapterFactory.linux({ host: '10.0.0.1', credentials: { username: 'u', password: '' }, expectedHostKeyFingerprint: null, useSudo: false });
    expect(typeof w.discover).toBe('function');
    expect(l.lastHostKeyFingerprint).toBeNull();
  });
});
