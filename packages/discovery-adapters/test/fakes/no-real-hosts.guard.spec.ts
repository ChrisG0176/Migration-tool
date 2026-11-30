/**
 * Self-test for the real-host guard (test/setup/no-real-hosts.ts), wired through
 * `setupFilesAfterEnv` in this package's Jest config. 10.255.255.1 is a non-routable
 * private address: if the guard did not work, these tests would hang or time out rather
 * than reach anything.
 */
import { spawnSync } from 'child_process';
import * as path from 'path';
import { Client as Ssh2Client } from 'ssh2';
import { WinRmClient } from '../../src/winrm/winrm-client';

// Plain require: the same module objects the guard patched.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const net = require('net') as typeof import('net');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const http = require('http') as typeof import('http');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const https = require('https') as typeof import('https');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const tls = require('tls') as typeof import('tls');

interface GuardApi {
  takeBlockedConnections(): Array<{ host: string; port?: string | number; via: string; testName?: string }>;
  isLoopback(host: string | undefined | null): boolean;
}
const guard = (): GuardApi => (globalThis as unknown as { __noRealHosts: GuardApi }).__noRealHosts;

const REAL = '10.255.255.1';
const BLOCKED = /\[no-real-hosts\] Blocked outbound connection to 10\.255\.255\.1/;

describe('no-real-hosts guard (ADR-009 §5)', () => {
  it('is installed by the Jest config', () => {
    expect(guard()).toBeDefined();
    expect(typeof guard().takeBlockedConnections).toBe('function');
  });

  it('blocks net.connect to a non-loopback address with a clear error', () => {
    expect(() => net.connect({ host: REAL, port: 5985 })).toThrow(BLOCKED);
    const hits = guard().takeBlockedConnections();
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ host: REAL, port: 5985, via: 'net.Socket.connect' });
    expect(hits[0].testName).toContain('blocks net.connect');
  });

  it('blocks net.createConnection(port, host) and new Socket().connect', () => {
    expect(() => net.createConnection(22, REAL)).toThrow(BLOCKED);
    expect(() => new net.Socket().connect(443, REAL)).toThrow(BLOCKED);
    expect(guard().takeBlockedConnections()).toHaveLength(2);
  });

  it('blocks http.request, http.get and https.request', () => {
    expect(() => http.request({ hostname: REAL, port: 5985, path: '/wsman', method: 'POST' })).toThrow(BLOCKED);
    expect(() => http.get(`http://${REAL}:5985/wsman`)).toThrow(BLOCKED);
    expect(() => https.request({ host: REAL, port: 5986 })).toThrow(BLOCKED);
    expect(guard().takeBlockedConnections().map((h) => h.via)).toEqual(['http.request', 'http.get', 'https.request']);
  });

  it('blocks tls.connect', () => {
    expect(() => tls.connect({ host: REAL, port: 5986 })).toThrow(BLOCKED);
    expect(guard().takeBlockedConnections()).toHaveLength(1);
  });

  it('blocks global fetch (undici)', async () => {
    await expect(fetch(`http://${REAL}:8080/`)).rejects.toThrow();
    const hits = guard().takeBlockedConnections();
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].host).toBe(REAL);
  });

  it('blocks the real WinRmClient (WinRM transport) without a fake installed', async () => {
    const client = new WinRmClient({ host: REAL, scheme: 'http', username: 'u', password: 'p', auth: 'basic', retries: 0 });
    await expect(client.executePowerShell('Get-Date')).rejects.toThrow(BLOCKED);
    expect(guard().takeBlockedConnections()[0]).toMatchObject({ host: REAL, port: 5985 });
  });

  it('blocks the real ssh2 Client (SSH transport) without a fake installed', () => {
    const conn = new Ssh2Client();
    conn.on('error', () => undefined);
    expect(() => conn.connect({ host: REAL, port: 22, username: 'u', password: 'p', readyTimeout: 1000 })).toThrow(BLOCKED);
    conn.end();
    expect(guard().takeBlockedConnections()[0]).toMatchObject({ host: REAL, port: 22 });
  });

  it('allows loopback so in-process servers (supertest) keep working', async () => {
    const server = net.createServer((s) => s.end('pong'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as import('net').AddressInfo;
    const reply = await new Promise<string>((resolve, reject) => {
      const sock = net.connect({ host: '127.0.0.1', port });
      let data = '';
      sock.on('data', (d) => (data += d.toString()));
      sock.on('end', () => resolve(data));
      sock.on('error', reject);
    });
    await new Promise((r) => server.close(r));
    expect(reply).toBe('pong');
    expect(guard().takeBlockedConnections()).toEqual([]);
  });

  it.each([
    ['localhost', true],
    ['127.0.0.1', true],
    ['127.10.0.5', true],
    ['::1', true],
    ['[::1]', true],
    ['::ffff:127.0.0.1', true],
    ['api.localhost', true],
    [undefined, true],
    ['10.255.255.1', false],
    ['192.168.1.10', false],
    ['hv01.corp.local', false],
    ['8.8.8.8', false],
    ['::ffff:10.0.0.1', false],
    ['128.0.0.1', false],
  ])('isLoopback(%p) === %p', (host, expected) => {
    expect(guard().isLoopback(host as string | undefined)).toBe(expected);
  });

  it(
    'fails a test whose code swallowed the blocked-connection error, and a test that swallowed a source-host write',
    () => {
      const pkgRoot = path.resolve(__dirname, '../..');
      const jestBin = require.resolve('jest/bin/jest');
      const run = spawnSync(
        process.execPath,
        [jestBin, '--rootDir', pkgRoot, '--testRegex', 'swallowed\\.fixture\\.ts$', '--json', '--ci', '--silent'],
        { cwd: pkgRoot, encoding: 'utf-8', timeout: 120000 },
      );
      const json = JSON.parse(run.stdout) as {
        testResults: Array<{ assertionResults: Array<{ title: string; status: string; failureMessages: string[] }> }>;
      };
      const results = json.testResults.flatMap((r) => r.assertionResults);
      const byTitle = Object.fromEntries(results.map((r) => [r.title, r]));

      expect(byTitle['swallows a real connection attempt'].status).toBe('failed');
      // HyperVAdapter defaults to WinRM over HTTPS on 5986 (ADR-006, M1-01).
      expect(byTitle['swallows a real connection attempt'].failureMessages.join('\n')).toMatch(
        /This test attempted \d+ real outbound connection\(s\) or DNS query\(ies\): 10\.255\.255\.1:5986 via https\.request/,
      );
      expect(byTitle['swallows a write sent to a source host'].status).toBe('failed');
      expect(byTitle['swallows a write sent to a source host'].failureMessages.join('\n')).toContain(
        "non read-only command(s) reached a source host",
      );
      expect(byTitle['clean test'].status).toBe('passed');
    },
    150000,
  );
});
