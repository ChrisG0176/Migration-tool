import { describe, expect, it } from 'vitest';
import {
  connectionStatusKey,
  connectionStatusTone,
  errorTypeForConnectionStatus,
  errorTypeKey,
  filterVms,
  firmwareApplies,
  formatCapacity,
  formatGb,
  isRunTerminal,
  parsePort,
  portAfterSchemeChange,
  defaultWinRmPort,
  runPollInterval,
  runStatusTone,
  vmDiskSummary,
  triStateKey,
} from './presentation';

describe('connection status', () => {
  it('maps every contract status to a tone', () => {
    expect(connectionStatusTone('ok')).toBe('success');
    expect(connectionStatusTone('auth-failed')).toBe('danger');
    expect(connectionStatusTone('unreachable')).toBe('danger');
    expect(connectionStatusTone('error')).toBe('danger');
    expect(connectionStatusTone('timeout')).toBe('warning');
    expect(connectionStatusTone('hyperv-role-missing')).toBe('warning');
    expect(connectionStatusTone('unknown')).toBe('neutral');
  });

  it('treats unrecognised or missing values as unknown', () => {
    expect(connectionStatusTone('something-new')).toBe('neutral');
    expect(connectionStatusKey('something-new')).toBe('unknown');
    expect(connectionStatusKey(null)).toBe('unknown');
    expect(connectionStatusKey('auth-failed')).toBe('auth-failed');
  });

  it('reads the §4a errorType→status mapping backwards', () => {
    expect(errorTypeForConnectionStatus('auth-failed')).toBe('auth');
    expect(errorTypeForConnectionStatus('unreachable')).toBe('connection');
    expect(errorTypeForConnectionStatus('timeout')).toBe('timeout');
    expect(errorTypeForConnectionStatus('hyperv-role-missing')).toBe('hyperv-role-missing');
    expect(errorTypeForConnectionStatus('error')).toBe('unknown');
    expect(errorTypeForConnectionStatus('ok')).toBeNull();
  });

  it('normalises error types for explanation lookup', () => {
    expect(errorTypeKey('auth')).toBe('auth');
    expect(errorTypeKey('remote-script')).toBe('remote-script');
    expect(errorTypeKey('weird')).toBe('unknown');
    expect(errorTypeKey(null)).toBeNull();
  });
});

describe('discovery runs', () => {
  it('knows terminal states and stops polling there', () => {
    for (const s of ['succeeded', 'partial', 'failed']) {
      expect(isRunTerminal(s)).toBe(true);
      expect(runPollInterval(s)).toBe(false);
    }
    for (const s of ['queued', 'running', undefined]) {
      expect(isRunTerminal(s)).toBe(false);
      expect(runPollInterval(s)).toBe(2000);
    }
  });

  it('maps run status tones', () => {
    expect(runStatusTone('succeeded')).toBe('success');
    expect(runStatusTone('partial')).toBe('warning');
    expect(runStatusTone('failed')).toBe('danger');
    expect(runStatusTone('running')).toBe('info');
    expect(runStatusTone('queued')).toBe('neutral');
  });
});

describe('WinRM port defaulting', () => {
  it('defaults to 5986 for https and 5985 for http', () => {
    expect(defaultWinRmPort('https')).toBe(5986);
    expect(defaultWinRmPort('http')).toBe(5985);
  });

  it('follows the default when the port was the previous default or empty', () => {
    expect(portAfterSchemeChange('5986', 'https', 'http')).toBe('5985');
    expect(portAfterSchemeChange('5985', 'http', 'https')).toBe('5986');
    expect(portAfterSchemeChange('', 'https', 'http')).toBe('5985');
  });

  it('keeps a custom port', () => {
    expect(portAfterSchemeChange('15986', 'https', 'http')).toBe('15986');
  });

  it('validates ports', () => {
    expect(parsePort('5986')).toBe(5986);
    expect(parsePort(' 1 ')).toBe(1);
    expect(parsePort('0')).toBeNull();
    expect(parsePort('65536')).toBeNull();
    expect(parsePort('59.86')).toBeNull();
    expect(parsePort('abc')).toBeNull();
    expect(parsePort('')).toBeNull();
  });
});

describe('unknown values are never rendered as 0', () => {
  it('formatGb returns null for null/undefined but formats a real 0', () => {
    expect(formatGb(null, 'en')).toBeNull();
    expect(formatGb(undefined, 'en')).toBeNull();
    expect(formatGb(0, 'en')).toBe('0 GB');
    expect(formatGb(1536.25, 'en')).toBe('1,536.3 GB');
    expect(formatGb(1.5, 'de')).toBe('1,5 GB');
  });

  it('capacity with unknown sides has no usage percent', () => {
    expect(formatCapacity(null, 100, 'en')).toEqual({ free: null, total: '100 GB', usedPercent: null });
    expect(formatCapacity(25, null, 'en')).toEqual({ free: '25 GB', total: null, usedPercent: null });
    expect(formatCapacity(25, 100, 'en').usedPercent).toBe(75);
  });

  it('VM disk summary uses backend diskCount/totalDiskVirtualGb; null total stays unknown', () => {
    expect(vmDiskSummary({ diskCount: 2, totalDiskVirtualGb: 100 }, 'en')).toEqual({ diskCount: 2, total: '100 GB' });
    expect(vmDiskSummary({ diskCount: 2, totalDiskVirtualGb: null }, 'en')).toEqual({ diskCount: 2, total: null });
    expect(vmDiskSummary({ diskCount: 0, totalDiskVirtualGb: 0 }, 'en')).toEqual({ diskCount: 0, total: '0 GB' });
    expect(vmDiskSummary({ diskCount: undefined, totalDiskVirtualGb: undefined }, 'en')).toEqual({ diskCount: null, total: null });
  });

  it('tri-state booleans keep null as unknown', () => {
    expect(triStateKey(true)).toBe('yes');
    expect(triStateKey(false)).toBe('no');
    expect(triStateKey(null)).toBe('unknown');
    expect(triStateKey(undefined)).toBe('unknown');
  });
});

describe('VM filters', () => {
  const vms = [
    { id: 'a', generation: 'gen1' as const, state: 'running' as const },
    { id: 'b', generation: 'gen2' as const, state: 'off' as const },
    { id: 'c', generation: 'gen2' as const, state: 'unknown' as const },
  ];
  it('filters by generation and state', () => {
    expect(filterVms(vms, { generation: 'all', state: 'all' }).map((v) => v.id)).toEqual(['a', 'b', 'c']);
    expect(filterVms(vms, { generation: 'gen2', state: 'all' }).map((v) => v.id)).toEqual(['b', 'c']);
    expect(filterVms(vms, { generation: 'all', state: 'unknown' }).map((v) => v.id)).toEqual(['c']);
    expect(filterVms(vms, { generation: 'gen1', state: 'off' })).toEqual([]);
  });

  it('firmware details apply to Gen2 only', () => {
    expect(firmwareApplies('gen2')).toBe(true);
    expect(firmwareApplies('gen1')).toBe(false);
    expect(firmwareApplies('gen1', 2)).toBe(true);
  });
});
