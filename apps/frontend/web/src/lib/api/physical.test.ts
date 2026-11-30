import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  getAccessToken: vi.fn(async () => 'test-token'),
  clearAccessTokenCache: vi.fn(),
  refreshSession: vi.fn(async () => null),
}));

import { ApiError } from '@/lib/api-client';
import { describeApiError } from '@/lib/api/errors';
import {
  buildRegisterServerBody,
  credentialKindsForFamily,
  deleteServer,
  discoverServer,
  getServer,
  getServerRun,
  listServerRuns,
  listServers,
  physicalPaths,
  registerServer,
  resetServerHostKey,
  serverErrorHintKey,
  testServerConnection,
  updateServer,
} from './physical';

const GATEWAY = 'http://localhost:3100/proxy';
const BASE = `${GATEWAY}/migration-center/standalone-inventory`;
const PID = '11111111-1111-4111-8111-111111111111';
const SID = '33333333-3333-4333-8333-333333333333';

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
      statusText: status >= 400 ? 'Error' : 'OK',
      headers: { 'Content-Type': 'application/json' },
    });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const bodyOf = (i: number) => JSON.parse(calls[i].init.body as string) as Record<string, unknown>;

describe('physical API paths (§4b, /migration-center/standalone-inventory)', () => {
  it('lists servers per project, with the osFamily filter only when set', async () => {
    await listServers({ migrationProjectId: PID });
    await listServers({ migrationProjectId: PID, osFamily: 'all' });
    await listServers({ migrationProjectId: PID, osFamily: 'linux' });
    expect(calls[0].url).toBe(`${BASE}/servers?migrationProjectId=${PID}`);
    expect(calls[1].url).toBe(`${BASE}/servers?migrationProjectId=${PID}`);
    expect(calls[2].url).toBe(`${BASE}/servers?migrationProjectId=${PID}&osFamily=linux`);
    expect(calls[0].init.method).toBe('GET');
    expect((calls[0].init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-token');
  });

  it('uses the server sub-routes and the run route', async () => {
    nextResponse = { status: 200, body: { id: SID, inventory: null, findings: [] } };
    await getServer(SID);
    nextResponse = { status: 200, body: { ok: true } };
    await testServerConnection(SID);
    nextResponse = { status: 202, body: { runId: 'run-1' } };
    await expect(discoverServer(SID)).resolves.toEqual({ runId: 'run-1' });
    nextResponse = { status: 200, body: [] };
    await listServerRuns(SID);
    await getServerRun('run-1');
    nextResponse = { status: 204 };
    await expect(deleteServer(SID)).resolves.toBeUndefined();

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      `GET ${BASE}/servers/${SID}`,
      `POST ${BASE}/servers/${SID}/test-connection`,
      `POST ${BASE}/servers/${SID}/discover`,
      `GET ${BASE}/servers/${SID}/runs`,
      `GET ${BASE}/runs/run-1`,
      `DELETE ${BASE}/servers/${SID}`,
    ]);
    // Never the deprecated legacy routes.
    expect(calls.some((c) => c.url.endsWith('/standalone-inventory/discover'))).toBe(false);
  });

  it('encodes ids into path segments', () => {
    expect(physicalPaths.server('a/b')).toBe('/migration-center/standalone-inventory/servers/a%2Fb');
    expect(physicalPaths.run('x?y')).toBe('/migration-center/standalone-inventory/runs/x%3Fy');
  });
});

describe('register / update bodies', () => {
  it('windows: contract fields with WinRM settings, no useSudo, default port omitted', async () => {
    nextResponse = { status: 201, body: { id: SID } };
    await registerServer({
      migrationProjectId: PID, address: '  srv01.lab.local ', osFamily: 'windows', credentialId: 'cred-w',
      port: null, winrmScheme: 'https', verifyCert: true, useSudo: true,
    });
    expect(calls[0]).toMatchObject({ url: `${BASE}/servers`, init: { method: 'POST' } });
    expect(bodyOf(0)).toEqual({
      migrationProjectId: PID, address: 'srv01.lab.local', osFamily: 'windows', credentialId: 'cred-w',
      winrmScheme: 'https', verifyCert: true,
    });
    // Never the legacy shape with inline secrets.
    expect(calls[0].init.body).not.toMatch(/password|hostAddress|username|secret/);
  });

  it('linux: useSudo and explicit port, no WinRM settings', () => {
    expect(buildRegisterServerBody({
      migrationProjectId: PID, address: '10.0.0.5', osFamily: 'linux', credentialId: 'cred-l',
      port: 2222, winrmScheme: 'http', verifyCert: false, useSudo: true,
    })).toEqual({ migrationProjectId: PID, address: '10.0.0.5', osFamily: 'linux', credentialId: 'cred-l', port: 2222, useSudo: true });
  });

  it('update sends only fields that apply to the family', async () => {
    await updateServer(SID, 'linux', { address: ' new ', useSudo: true, winrmScheme: 'http', verifyCert: false });
    expect(calls[0]).toMatchObject({ url: `${BASE}/servers/${SID}`, init: { method: 'PATCH' } });
    expect(bodyOf(0)).toEqual({ address: 'new', useSudo: true });

    await updateServer(SID, 'windows', { port: null, winrmScheme: 'http', useSudo: true });
    expect(bodyOf(1)).toEqual({ port: null, winrmScheme: 'http' });
  });

  it('host key reset is a PATCH with resetHostKey only', async () => {
    await resetServerHostKey(SID);
    expect(calls[0]).toMatchObject({ url: `${BASE}/servers/${SID}`, init: { method: 'PATCH' } });
    expect(bodyOf(0)).toEqual({ resetHostKey: true });
  });

  it('credential kinds per family (§4b: 400 on mismatch)', () => {
    expect(credentialKindsForFamily('windows')).toEqual(['winrm']);
    expect(credentialKindsForFamily('linux')).toEqual(['ssh-password', 'ssh-key']);
  });
});

describe('error mapping', () => {
  async function failWith(status: number, body: unknown, op: () => Promise<unknown>) {
    nextResponse = { status, body };
    return op().catch((e: unknown) => e);
  }

  it('409 on register → duplicate address hint, backend message kept', async () => {
    const err = await failWith(409, { statusCode: 409, message: 'Server already registered', requestId: 'req-1' }, () =>
      registerServer({ migrationProjectId: PID, address: 'a', osFamily: 'windows', credentialId: 'c' }));
    expect(err).toBeInstanceOf(ApiError);
    expect(serverErrorHintKey('register', err)).toBe('duplicateAddress');
    expect(describeApiError(err)).toMatchObject({ status: 409, message: 'Server already registered', requestId: 'req-1' });
  });

  it('400 validation details (credential kind / target policy) are passed through', async () => {
    const err = await failWith(400, { statusCode: 400, message: ['credential kind ssh-key does not match osFamily windows', 'address is not allowed'], error: 'Bad Request' }, () =>
      registerServer({ migrationProjectId: PID, address: '127.0.0.1', osFamily: 'windows', credentialId: 'c' }));
    expect(serverErrorHintKey('register', err)).toBe('registerInvalid');
    expect(describeApiError(err).details).toEqual(['credential kind ssh-key does not match osFamily windows', 'address is not allowed']);
  });

  it('409 on discover → OS family missing; 403 on reset → admin only; others no hint', async () => {
    const conflict = await failWith(409, { message: 'osFamily is not set' }, () => discoverServer(SID));
    expect(serverErrorHintKey('discover', conflict)).toBe('osFamilyMissing');
    const forbidden = await failWith(403, { message: 'Forbidden' }, () => resetServerHostKey(SID));
    expect(serverErrorHintKey('resetHostKey', forbidden)).toBe('resetHostKeyForbidden');
    const server = await failWith(500, { message: 'boom' }, () => deleteServer(SID));
    expect(serverErrorHintKey('delete', server)).toBeNull();
    expect(serverErrorHintKey('register', new Error('network'))).toBeNull();
  });

  it('a failed test-connection result is data, not an exception', async () => {
    nextResponse = { status: 200, body: { ok: false, errorType: 'host-key-mismatch', message: 'host key changed' } };
    await expect(testServerConnection(SID)).resolves.toEqual({ ok: false, errorType: 'host-key-mismatch', message: 'host key changed' });
  });

  it('passes null summary values through (not coerced to 0/false)', async () => {
    nextResponse = { status: 200, body: [{ id: SID, totalDiskGb: null, isVirtual: null, blockerCount: 0, findingCounts: { blocker: 0, warning: 2, info: 0 } }] };
    const [s] = await listServers({ migrationProjectId: PID });
    expect(s.totalDiskGb).toBeNull();
    expect(s.isVirtual).toBeNull();
    expect(s.findingCounts.warning).toBe(2);
  });
});
