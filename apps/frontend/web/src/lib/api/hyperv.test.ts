import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  getAccessToken: vi.fn(async () => 'test-token'),
  clearAccessTokenCache: vi.fn(),
  refreshSession: vi.fn(async () => null),
}));

import { ApiError } from '@/lib/api-client';
import {
  deleteHost,
  discoverHost,
  getRun,
  getVm,
  hypervPaths,
  listHostRuns,
  listHostSwitches,
  listHosts,
  listVms,
  registerHost,
  testHostConnection,
  updateHost,
} from './hyperv';

const GATEWAY = 'http://localhost:3100/proxy';
const PID = '11111111-1111-4111-8111-111111111111';
const HID = '22222222-2222-4222-8222-222222222222';

type Call = { url: string; init: RequestInit };
let calls: Call[];
let nextResponse: { status: number; body?: unknown };

beforeEach(() => {
  calls = [];
  nextResponse = { status: 200, body: [] };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const { status, body } = nextResponse;
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      statusText: status === 409 ? 'Conflict' : 'OK',
      headers: { 'Content-Type': 'application/json' },
    });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hyperv API paths (ADR-010: /migration-center/<controller>/...)', () => {
  it('lists hosts per project', async () => {
    await listHosts(PID);
    expect(calls[0].url).toBe(`${GATEWAY}/migration-center/hyperv-inventory/hosts?migrationProjectId=${PID}`);
    expect(calls[0].init.method).toBe('GET');
    expect((calls[0].init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-token');
  });

  it('registers a host with exactly the contract fields', async () => {
    nextResponse = { status: 201, body: { id: HID, connectionStatus: 'unknown' } };
    await registerHost({
      migrationProjectId: PID,
      address: '  hv01.lab.local ',
      role: 'source',
      credentialId: 'cred-1',
      winrmScheme: 'https',
      winrmPort: 5986,
      verifyCert: true,
    });
    expect(calls[0].url).toBe(`${GATEWAY}/migration-center/hyperv-inventory/hosts`);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      migrationProjectId: PID,
      address: 'hv01.lab.local',
      role: 'source',
      credentialId: 'cred-1',
      winrmScheme: 'https',
      winrmPort: 5986,
      verifyCert: true,
    });
    // Never the legacy shape.
    expect(calls[0].init.body).not.toMatch(/password|hostAddress|username/);
  });

  it('patches, deletes, tests and discovers on host sub-routes', async () => {
    await updateHost(HID, { winrmPort: 5985, winrmScheme: 'http' });
    expect(calls[0]).toMatchObject({ url: `${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}`, init: { method: 'PATCH' } });

    nextResponse = { status: 204 };
    await deleteHost(HID);
    expect(calls[1]).toMatchObject({ url: `${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}`, init: { method: 'DELETE' } });

    nextResponse = { status: 200, body: { ok: false, errorType: 'auth', message: 'Access denied' } };
    const res = await testHostConnection(HID);
    expect(calls[2]).toMatchObject({ url: `${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}/test-connection`, init: { method: 'POST' } });
    expect(res).toEqual({ ok: false, errorType: 'auth', message: 'Access denied' });

    nextResponse = { status: 202, body: { runId: 'run-1' } };
    await expect(discoverHost(HID)).resolves.toEqual({ runId: 'run-1' });
    expect(calls[3].url).toBe(`${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}/discover`);
  });

  it('reads runs, switches and VM detail', async () => {
    await listHostRuns(HID);
    await getRun('run-1');
    await listHostSwitches(HID);
    await getVm('vm-1');
    expect(calls.map((c) => c.url)).toEqual([
      `${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}/runs`,
      `${GATEWAY}/migration-center/hyperv-inventory/runs/run-1`,
      `${GATEWAY}/migration-center/hyperv-inventory/hosts/${HID}/switches`,
      `${GATEWAY}/migration-center/hyperv-inventory/vms/vm-1`,
    ]);
  });

  it('builds the VM list query: hostId wins over project, presence passed through', async () => {
    await listVms({ migrationProjectId: PID, presence: 'all' });
    await listVms({ migrationProjectId: PID, hostId: HID, presence: 'missing' });
    expect(calls[0].url).toBe(`${GATEWAY}/migration-center/hyperv-inventory/vms?migrationProjectId=${PID}&presence=all`);
    expect(calls[1].url).toBe(`${GATEWAY}/migration-center/hyperv-inventory/vms?hostId=${HID}&presence=missing`);
  });

  it('passes list-item disk aggregates and host VM counts through unchanged (null is not coerced to 0)', async () => {
    nextResponse = { status: 200, body: [{ id: 'vm-1', diskCount: 3, totalDiskVirtualGb: null }] };
    const vms = await listVms({ migrationProjectId: PID });
    expect(vms[0].diskCount).toBe(3);
    expect(vms[0].totalDiskVirtualGb).toBeNull();
    expect(vms[0]).not.toHaveProperty('disks');

    nextResponse = { status: 200, body: [{ id: HID, vmCount: 12, runningVmCount: 7 }] };
    const hosts = await listHosts(PID);
    expect(hosts[0]).toMatchObject({ vmCount: 12, runningVmCount: 7 });
  });

  it('treats 202 discover and 204 delete as success', async () => {
    nextResponse = { status: 202, body: { runId: 'run-2' } };
    await expect(discoverHost(HID)).resolves.toEqual({ runId: 'run-2' });
    nextResponse = { status: 204 };
    await expect(deleteHost(HID)).resolves.toBeUndefined();
  });

  it('encodes ids into path segments', () => {
    expect(hypervPaths.host('a/b')).toBe('/migration-center/hyperv-inventory/hosts/a%2Fb');
  });

  it('surfaces backend errors as ApiError with the body', async () => {
    nextResponse = { status: 409, body: { statusCode: 409, message: 'Host already registered', requestId: 'req-9' } };
    const err = await registerHost({
      migrationProjectId: PID, address: 'hv01', role: 'both', credentialId: 'c', winrmScheme: 'https', winrmPort: 5986, verifyCert: true,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).body).toMatchObject({ message: 'Host already registered' });
  });
});
