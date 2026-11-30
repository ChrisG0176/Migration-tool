import { describe, expect, it } from 'vitest';
import type { AssessmentFindingV1 } from '@pwt-ms/types';
import {
  countFindingKinds,
  defaultServerPort,
  effectivePort,
  errorTypeForPhysicalStatus,
  evidenceRows,
  filterServices,
  findingKind,
  formatBytes,
  hostKeyState,
  hvModuleRows,
  isFailureStatus,
  physicalErrorTypeKey,
  physicalStatusKey,
  physicalStatusTone,
  serverActions,
  sortFindings,
  usedPercent,
  volumeMountLabel,
} from './presentation';

const f = (over: Partial<AssessmentFindingV1>): AssessmentFindingV1 => ({
  ruleId: 'r', ruleVersion: 1, result: 'warn', severity: 'warning', title: 't', explanation: 'e',
  evidence: {}, correctiveActions: [], ref: null, ...over,
});

describe('formatBytes (binary units, null = unknown)', () => {
  it('formats sizes', () => {
    expect(formatBytes(0, 'en')).toBe('0 B');
    expect(formatBytes(512, 'en')).toBe('512 B');
    expect(formatBytes(1536, 'en')).toBe('1.5 KiB');
    expect(formatBytes(500 * 1024 ** 3, 'en')).toBe('500 GiB');
    expect(formatBytes(2 * 1024 ** 4, 'en')).toBe('2 TiB');
    expect(formatBytes(2040 * 1024 ** 3, 'en')).toBe('1.99 TiB');
    expect(formatBytes(1.5 * 1024 ** 3, 'de')).toBe('1,5 GiB');
  });

  it('never turns unknown into 0', () => {
    expect(formatBytes(null, 'en')).toBeNull();
    expect(formatBytes(undefined, 'en')).toBeNull();
    expect(formatBytes(Number.NaN, 'en')).toBeNull();
    expect(formatBytes(-1, 'en')).toBeNull();
  });

  it('usedPercent needs both values', () => {
    expect(usedPercent(100, 25)).toBe(75);
    expect(usedPercent(null, 25)).toBeNull();
    expect(usedPercent(100, null)).toBeNull();
    expect(usedPercent(0, 0)).toBeNull();
  });
});

describe('connection status (§4b mapping)', () => {
  it('maps all statuses to tones and keys', () => {
    expect(physicalStatusTone('ok')).toBe('success');
    expect(physicalStatusTone('host-key-mismatch')).toBe('danger');
    expect(physicalStatusTone('unsupported-os')).toBe('warning');
    expect(physicalStatusTone('something-new')).toBe('neutral');
    expect(physicalStatusKey('host-key-mismatch')).toBe('host-key-mismatch');
    expect(physicalStatusKey('hyperv-role-missing')).toBe('unknown');
    expect(physicalStatusKey(null)).toBe('unknown');
  });

  it('reads the error mapping backwards', () => {
    expect(errorTypeForPhysicalStatus('auth-failed')).toBe('auth');
    expect(errorTypeForPhysicalStatus('unreachable')).toBe('connection');
    expect(errorTypeForPhysicalStatus('host-key-mismatch')).toBe('host-key-mismatch');
    expect(errorTypeForPhysicalStatus('unsupported-os')).toBe('unsupported-os');
    expect(errorTypeForPhysicalStatus('error')).toBe('unknown');
    expect(errorTypeForPhysicalStatus('ok')).toBeNull();
  });

  it('knows the M2 error types; unrecognised → unknown', () => {
    expect(physicalErrorTypeKey('host-key-mismatch')).toBe('host-key-mismatch');
    expect(physicalErrorTypeKey('unsupported-os')).toBe('unsupported-os');
    expect(physicalErrorTypeKey('weird')).toBe('unknown');
    expect(physicalErrorTypeKey(null)).toBeNull();
  });

  it('failure statuses', () => {
    expect(isFailureStatus('ok')).toBe(false);
    expect(isFailureStatus('unknown')).toBe(false);
    expect(isFailureStatus('timeout')).toBe(true);
    expect(isFailureStatus('host-key-mismatch')).toBe(true);
  });
});

describe('ports', () => {
  it('family defaults and NULL = default', () => {
    expect(defaultServerPort('linux')).toBe(22);
    expect(defaultServerPort('windows', 'https')).toBe(5986);
    expect(defaultServerPort('windows', 'http')).toBe(5985);
    expect(effectivePort({ port: null, osFamily: 'linux', winrmScheme: 'https' })).toBe(22);
    expect(effectivePort({ port: 2222, osFamily: 'linux', winrmScheme: 'https' })).toBe(2222);
    expect(effectivePort({ port: null, osFamily: null, winrmScheme: 'https' })).toBeNull();
  });
});

describe('findings', () => {
  it('orders blockers first, then unknown, then warnings, info; passes are dropped', () => {
    const sorted = sortFindings([
      f({ ruleId: 'info', severity: 'info', result: 'warn' }),
      f({ ruleId: 'warn', severity: 'warning', result: 'warn' }),
      f({ ruleId: 'pass', severity: 'blocker', result: 'pass' }),
      f({ ruleId: 'unknown-blocker', severity: 'blocker', result: 'unknown' }),
      f({ ruleId: 'fail-blocker', severity: 'blocker', result: 'fail' }),
      f({ ruleId: 'unknown-warning', severity: 'warning', result: 'unknown' }),
    ]);
    expect(sorted.map((x) => x.ruleId)).toEqual(['fail-blocker', 'unknown-blocker', 'unknown-warning', 'warn', 'info']);
  });

  it('unknown is its own kind, never a pass and never a confirmed blocker', () => {
    expect(findingKind({ result: 'unknown', severity: 'blocker' })).toBe('unknown');
    expect(findingKind({ result: 'fail', severity: 'blocker' })).toBe('blocker');
    expect(findingKind({ result: 'warn', severity: 'warning' })).toBe('warning');
    expect(findingKind({ result: 'warn', severity: 'info' })).toBe('info');
    expect(countFindingKinds([
      f({ result: 'fail', severity: 'blocker' }),
      f({ result: 'unknown', severity: 'blocker' }),
      f({ result: 'pass', severity: 'blocker' }),
    ])).toEqual({ blocker: 1, unknown: 1, warning: 0, info: 0 });
  });

  it('renders evidence as key/value rows', () => {
    expect(evidenceRows({ diskKey: 'disk:serial:X', sizeBytes: 3298534883328, isDynamic: true, missing: null, mods: ['hv_vmbus', 'hv_netvsc'], nested: { a: 1 } })).toEqual([
      { key: 'diskKey', value: 'disk:serial:X' },
      { key: 'sizeBytes', value: '3298534883328' },
      { key: 'isDynamic', value: 'true' },
      { key: 'missing', value: null },
      { key: 'mods', value: 'hv_vmbus, hv_netvsc' },
      { key: 'nested', value: '{"a":1}' },
    ]);
    expect(evidenceRows(null)).toEqual([]);
  });
});

describe('services, volumes, Hyper-V modules', () => {
  const services = [
    { name: 'sshd', displayName: 'OpenSSH', state: 'running', startMode: 'enabled', account: null },
    { name: 'MSSQLSERVER', displayName: 'SQL Server', state: 'stopped', startMode: 'manual', account: 'NT Service\\MSSQLSERVER' },
  ];
  it('searches services case-insensitively and sorts by name', () => {
    expect(filterServices(services, '').map((s) => s.name)).toEqual(['MSSQLSERVER', 'sshd']);
    expect(filterServices(services, 'sql').map((s) => s.name)).toEqual(['MSSQLSERVER']);
    expect(filterServices(services, 'RUNNING').map((s) => s.name)).toEqual(['sshd']);
    expect(filterServices(services, 'nothing')).toEqual([]);
  });

  it('volume mount labels', () => {
    expect(volumeMountLabel({ driveLetter: 'C', mountPoints: [] })).toBe('C:');
    expect(volumeMountLabel({ driveLetter: null, mountPoints: ['/', '/boot'] })).toBe('/, /boot');
    expect(volumeMountLabel({ driveLetter: null, mountPoints: [] })).toBeNull();
  });

  it('module rows: loaded/available/missing, and unknown when not collected', () => {
    const rows = hvModuleRows({ modulesLoaded: ['hv_vmbus'], modulesAvailable: ['hv_vmbus', 'hv_storvsc'] });
    expect(rows.slice(0, 3)).toEqual([
      { name: 'hv_vmbus', required: true, state: 'loaded' },
      { name: 'hv_storvsc', required: true, state: 'available' },
      { name: 'hv_netvsc', required: true, state: 'missing' },
    ]);
    expect(hvModuleRows(null).every((r) => r.state === 'unknown')).toBe(true);
  });
});

describe('host key state (ADR-013)', () => {
  it('only Linux has a host key', () => {
    expect(hostKeyState({ osFamily: 'windows', connectionStatus: 'ok', sshHostKeySha256: null })).toBe('not-applicable');
    expect(hostKeyState({ osFamily: 'linux', connectionStatus: 'unknown', sshHostKeySha256: null })).toBe('not-pinned');
    expect(hostKeyState({ osFamily: 'linux', connectionStatus: 'ok', sshHostKeySha256: 'SHA256:abc' })).toBe('pinned');
    expect(hostKeyState({ osFamily: 'linux', connectionStatus: 'host-key-mismatch', sshHostKeySha256: 'SHA256:abc' })).toBe('mismatch');
  });
});

describe('role gating (serverActions mirrors §4b @Roles)', () => {
  const linuxPinned = { osFamily: 'linux' as const, connectionStatus: 'ok' as const, sshHostKeySha256: 'SHA256:abc' };
  const linuxMismatch = { ...linuxPinned, connectionStatus: 'host-key-mismatch' as const };
  const windows = { osFamily: 'windows' as const, connectionStatus: 'ok' as const, sshHostKeySha256: null };

  it('viewer sees no mutating action', () => {
    for (const roles of [['viewer'], [], undefined]) {
      expect(serverActions(roles, linuxMismatch)).toEqual({
        register: false, test: false, discover: false, edit: false, delete: false, resetHostKey: false,
      });
    }
  });

  it('engineer operates but cannot delete or reset host keys', () => {
    expect(serverActions(['engineer'], linuxMismatch)).toEqual({
      register: true, test: true, discover: true, edit: true, delete: false, resetHostKey: false,
    });
  });

  it('admin can delete; reset only for a pinned/mismatched Linux key', () => {
    expect(serverActions(['admin'], linuxMismatch)).toMatchObject({ delete: true, resetHostKey: true });
    expect(serverActions(['admin'], linuxPinned).resetHostKey).toBe(true);
    expect(serverActions(['admin'], { ...linuxPinned, sshHostKeySha256: null }).resetHostKey).toBe(false);
    expect(serverActions(['admin'], windows).resetHostKey).toBe(false);
  });

  it('without a server only "register" applies', () => {
    expect(serverActions(['admin'])).toEqual({
      register: true, test: false, discover: false, edit: false, delete: false, resetHostKey: false,
    });
  });
});
