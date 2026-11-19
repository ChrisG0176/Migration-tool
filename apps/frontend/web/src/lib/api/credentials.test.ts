import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  getAccessToken: vi.fn(async () => 'test-token'),
  clearAccessTokenCache: vi.fn(),
  refreshSession: vi.fn(async () => null),
}));

import { ApiError } from '@/lib/api-client';
import { describeApiError, isApiStatus } from './errors';
import { buildCreateCredentialBody, createCredential, credentialsPath, deleteCredential, listCredentials } from './credentials';

const GATEWAY = 'http://localhost:3100/proxy';
let calls: { url: string; init: RequestInit }[];
let next: { status: number; body?: unknown };

beforeEach(() => {
  calls = [];
  next = { status: 200, body: [] };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(next.status === 204 ? null : JSON.stringify(next.body ?? {}), { status: next.status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('credentials API', () => {
  it('lists with and without project filter', async () => {
    await listCredentials('p1');
    await listCredentials(null);
    expect(calls[0].url).toBe(`${GATEWAY}/migration-center/credentials?migrationProjectId=p1`);
    expect(calls[1].url).toBe(`${GATEWAY}/migration-center/credentials`);
    expect(credentialsPath(undefined)).toBe('/migration-center/credentials');
  });

  it('builds the create body: trims, omits empty domain, passphrase only for ssh-key', () => {
    expect(buildCreateCredentialBody({ name: ' n ', kind: 'winrm', username: ' u ', domain: '  ', secret: 's', passphrase: 'x' }))
      .toEqual({ name: 'n', kind: 'winrm', username: 'u', secret: 's' });
    expect(buildCreateCredentialBody({ name: 'n', kind: 'winrm', username: 'u', domain: 'LAB', secret: 's', migrationProjectId: 'p1' }))
      .toEqual({ name: 'n', kind: 'winrm', username: 'u', domain: 'LAB', secret: 's', migrationProjectId: 'p1' });
    expect(buildCreateCredentialBody({ name: 'n', kind: 'ssh-key', username: 'u', domain: 'LAB', secret: 'PEM', passphrase: 'pp' }))
      .toEqual({ name: 'n', kind: 'ssh-key', username: 'u', secret: 'PEM', passphrase: 'pp' });
  });

  it('posts the secret once and returns metadata only', async () => {
    next = { status: 201, body: { id: 'c1', name: 'n', kind: 'winrm', username: 'u', domain: null, createdAt: '2026-11-18T00:00:00Z' } };
    const meta = await createCredential({ name: 'n', kind: 'winrm', username: 'u', secret: 'p@ss' });
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string).secret).toBe('p@ss');
    expect(meta).not.toHaveProperty('secret');
  });

  it('propagates 409 "in use" on delete', async () => {
    next = { status: 409, body: { statusCode: 409, message: 'Credential is still referenced by: hyperv-host', requestId: 'r1' } };
    const err = await deleteCredential('c1').catch((e: unknown) => e);
    expect(calls[0]).toMatchObject({ url: `${GATEWAY}/migration-center/credentials/c1`, init: { method: 'DELETE' } });
    expect(isApiStatus(err, 409)).toBe(true);
    expect(describeApiError(err)).toEqual({
      status: 409,
      message: 'Credential is still referenced by: hyperv-host',
      details: [],
      requestId: 'r1',
      correlationId: undefined,
    });
  });
});

describe('describeApiError', () => {
  it('handles Nest validation arrays', () => {
    const info = describeApiError(new ApiError('400 Bad Request', 400, {
      statusCode: 400, error: 'Bad Request', message: ['name must be shorter', 'winrmPort must be an integer'],
    }));
    expect(info.message).toBe('Bad Request');
    expect(info.details).toEqual(['name must be shorter', 'winrmPort must be an integer']);
  });

  it('falls back to the HTTP status text without a body', () => {
    expect(describeApiError(new ApiError('502 Bad Gateway', 502)).message).toBe('502 Bad Gateway');
  });

  it('reports network failures with a null status', () => {
    expect(describeApiError(new TypeError('Failed to fetch'))).toEqual({ status: null, message: 'Failed to fetch', details: [] });
  });
});
