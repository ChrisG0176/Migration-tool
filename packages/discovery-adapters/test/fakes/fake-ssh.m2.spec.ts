/**
 * M2 self-tests for the ssh2 fake: host key verification (ADR-013), `sudo -n` semantics and
 * per-statement answers for batched scripts (§4b). Output strings are SYNTHETIC.
 *
 * The "real ssh2" block runs an in-process ssh2 Server on 127.0.0.1 (loopback is allowed by
 * test/setup/no-real-hosts.ts) to prove the fake's host-key behaviour matches ssh2 1.x.
 */
import { AddressInfo } from 'net';
import { createHash } from 'crypto';
import { Client as Ssh2Client, Server as Ssh2Server, utils as ssh2Utils } from 'ssh2';
import {
  fakeHostKeyBlob,
  FakePhysicalHost,
  fakeSsh2ClientFactory,
  FakeSshHost,
  fingerprintOf,
  installFakeSshTransport,
  ReadOnlyViolationError,
} from './index';

type Cfg = Record<string, unknown>;

/** Connects (and optionally runs one command) the way an adapter would. */
function sshRun(host: string, cfg: Cfg = {}, command?: string, ClientCtor: new () => Ssh2Client = Ssh2Client) {
  return new Promise<{ stdout: string; stderr: string; code: number; events: string[] }>((resolve, reject) => {
    const conn = new ClientCtor();
    const events: string[] = [];
    conn.on('handshake', () => events.push('handshake'));
    conn.on('close', () => events.push('close'));
    conn.on('error', (e) => {
      events.push('error');
      reject(Object.assign(e, { events }));
    });
    conn.on('ready', () => {
      events.push('ready');
      if (!command) {
        conn.end();
        return resolve({ stdout: '', stderr: '', code: 0, events });
      }
      conn.exec(command, (err, stream) => {
        if (err) {
          conn.end();
          return reject(err);
        }
        let stdout = '';
        let stderr = '';
        stream.on('data', (d: Buffer) => (stdout += d.toString()));
        stream.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
        stream.on('close', (code: number) => {
          conn.end();
          resolve({ stdout, stderr, code, events });
        });
      });
    });
    conn.connect({ host, port: 22, username: 'svc-inventory', password: 'fake-only-secret', readyTimeout: 20000, ...cfg });
  });
}

const flush = () => new Promise((r) => setImmediate(r));

describe('ssh2 fake: host key verification (ADR-013)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('host keys are deterministic, structurally valid ssh-ed25519 blobs with OpenSSH fingerprints', () => {
    const a = new FakeSshHost({ hostname: 'lnx-a' });
    const a2 = new FakeSshHost({ hostname: 'lnx-a' });
    const b = new FakeSshHost({ hostname: 'lnx-b' });
    expect(a.hostKey.equals(a2.hostKey)).toBe(true);
    expect(a.hostKeyFingerprint).toBe(a2.hostKeyFingerprint);
    expect(a.hostKeyFingerprint).not.toBe(b.hostKeyFingerprint);
    expect(a.hostKeyFingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/); // 32 bytes, base64 without '='

    // ssh2 itself parses the blob as an ed25519 public key and re-serialises it unchanged.
    const parsed = ssh2Utils.parseKey(`ssh-ed25519 ${a.hostKey.toString('base64')}`);
    if (parsed instanceof Error) throw parsed;
    const key = Array.isArray(parsed) ? parsed[0] : parsed;
    expect(key.type).toBe('ssh-ed25519');
    expect(key.getPublicSSH().equals(a.hostKey)).toBe(true);

    expect(fingerprintOf(a.hostKey)).toBe('SHA256:' + createHash('sha256').update(a.hostKey).digest('base64').replace(/=+$/, ''));
    expect(new FakeSshHost({ hostname: 'x', hostKey: 'seed-1' }).hostKey.equals(fakeHostKeyBlob('seed-1'))).toBe(true);
    const raw = fakeHostKeyBlob('explicit');
    expect(new FakeSshHost({ hostname: 'y', hostKey: raw }).hostKeyFingerprint).toBe(fingerprintOf(raw));
  });

  it('sync verifier: accepted key → handshake, then auth, then ready', async () => {
    const host = new FakePhysicalHost({ hostname: 'lnx01', addresses: ['10.0.1.21'] }).on(/^id -u$/, { stdout: '1001\n' });
    const transport = installFakeSshTransport([host]);
    const seen: Buffer[] = [];
    const r = await sshRun('10.0.1.21', { hostVerifier: (key: Buffer) => (seen.push(key), fingerprintOf(key) === host.hostKeyFingerprint) }, 'id -u');
    expect(r).toMatchObject({ stdout: '1001\n', code: 0 });
    expect(r.events.slice(0, 2)).toEqual(['handshake', 'ready']);
    expect(seen).toHaveLength(1);
    expect(Buffer.isBuffer(seen[0]) && seen[0].equals(host.hostKey)).toBe(true);
    expect(host.hostKeyChecks).toBe(1);
    expect(host.authAttempts).toBe(1);
    expect(host.lastOfferedUsername).toBe('svc-inventory');
    expect(host.lastOfferedAuth).toBe('password');
    expect(transport.connects[0]).toEqual({ host: '10.0.1.21', port: 22, username: 'svc-inventory', auth: 'password', hostKeyVerified: true });
  });

  it('sync verifier: a rejected key aborts with ssh2\'s error BEFORE any credential is offered', async () => {
    const host = new FakePhysicalHost({ hostname: 'lnx01' }).on(/.*/, { stdout: 'never' });
    const transport = installFakeSshTransport([host]);
    const err = await sshRun('lnx01', { hostVerifier: () => false }, 'id -u').catch((e) => e);
    expect(err.message).toBe('Host denied (verification failed)');
    expect(err.level).toBe('handshake');
    expect(err.fatal).toBe(true);
    await flush();
    await flush();
    expect(err.events).toEqual(['error', 'close']);
    expect(host.hostKeyRejections).toBe(1);
    expect(host.authAttempts).toBe(0);
    expect(host.lastOfferedPassword).toBeUndefined();
    expect(host.lastOfferedUsername).toBeUndefined();
    expect(host.executedCommands()).toEqual([]);
    expect(host.commandLog).toEqual([expect.objectContaining({ command: '<connect>', outcome: 'failed', failure: 'host-key-rejected' })]);
    expect(transport.connects[0].hostKeyVerified).toBe(false);
  });

  it('callback verifier (async) accepts and rejects; a second verify() call is ignored', async () => {
    const host = new FakeSshHost({ hostname: 'lnx02' }).on(/^true$/, { stdout: '' });
    installFakeSshTransport([host]);
    const ok = await sshRun('lnx02', {
      hostVerifier: (_k: Buffer, verify: (ok: boolean) => void) => {
        setTimeout(() => {
          verify(true);
          verify(false);
        }, 1);
      },
    });
    expect(ok.events).toContain('ready');

    const err = await sshRun('lnx02', { hostVerifier: (_k: Buffer, verify: (ok: boolean) => void) => void setImmediate(() => verify(false)) }).catch((e) => e);
    expect(err.message).toBe('Host denied (verification failed)');
    expect(host.authAttempts).toBe(1); // only the accepted connection authenticated
    expect(host.hostKeyChecks).toBe(2);
  });

  it('like ssh2, only a strict `false` rejects (null/0 returned synchronously are accepted)', async () => {
    const host = new FakeSshHost({ hostname: 'lnx03' });
    installFakeSshTransport([host]);
    await expect(sshRun('lnx03', { hostVerifier: () => null })).resolves.toMatchObject({ events: expect.arrayContaining(['ready']) });
    await expect(sshRun('lnx03', { hostVerifier: () => 0 })).resolves.toMatchObject({ events: expect.arrayContaining(['ready']) });
  });

  it('hostHash: the verifier receives the hex digest of the blob', async () => {
    const host = new FakeSshHost({ hostname: 'lnx04' });
    installFakeSshTransport([host]);
    const seen: unknown[] = [];
    await sshRun('lnx04', { hostHash: 'sha256', hostVerifier: (k: string) => (seen.push(k), true) });
    expect(seen).toEqual([createHash('sha256').update(host.hostKey).digest('hex')]);
  });

  it('no hostVerifier: accepted by default and no verification recorded', async () => {
    const host = new FakeSshHost({ hostname: 'lnx05' });
    const transport = installFakeSshTransport([host]);
    await sshRun('lnx05');
    expect(host.hostKeyChecks).toBe(0);
    expect(transport.connects[0]).not.toHaveProperty('hostKeyVerified');
  });

  it('rotateHostKey(): a pinned fingerprint stops matching (rotation / MITM) and no password is sent', async () => {
    const host = new FakePhysicalHost({ hostname: 'lnx06', addresses: ['10.0.1.26'] }).on(/^hostname$/, { stdout: 'lnx06\n' });
    installFakeSshTransport([host]);
    // First connection: TOFU pin.
    let pinned: string | undefined;
    const tofu = (key: Buffer) => {
      const fp = fingerprintOf(key);
      if (!pinned) pinned = fp;
      return fp === pinned;
    };
    await expect(sshRun('10.0.1.26', { hostVerifier: tofu }, 'hostname')).resolves.toMatchObject({ stdout: 'lnx06\n' });
    expect(pinned).toBe(host.hostKeyFingerprint);

    const before = host.hostKeyFingerprint;
    const after = host.rotateHostKey();
    expect(after).not.toBe(before);
    expect(host.hostKeyFingerprint).toBe(after);
    host.lastOfferedPassword = undefined;

    const err = await sshRun('10.0.1.26', { hostVerifier: tofu, password: 'second-fake-secret' }, 'hostname').catch((e) => e);
    expect(err.message).toBe('Host denied (verification failed)');
    expect(host.authAttempts).toBe(1);
    expect(host.lastOfferedPassword).toBeUndefined(); // the second secret never reached the host
    expect(host.executedCommands()).toEqual(['hostname']);

    // rotateHostKey(seed) is deterministic.
    expect(host.rotateHostKey('fixed-seed')).toBe(fingerprintOf(fakeHostKeyBlob('fixed-seed')));
  });

  it('transport failures happen before host key verification; auth failures after it', async () => {
    const host = new FakeSshHost({ hostname: 'lnx07' }).failNext('connection-refused').failNext('auth');
    installFakeSshTransport([host]);
    const verifier = jest.fn(() => true);
    await expect(sshRun('lnx07', { hostVerifier: verifier })).rejects.toThrow(/ECONNREFUSED/);
    expect(verifier).not.toHaveBeenCalled();
    await expect(sshRun('lnx07', { hostVerifier: verifier })).rejects.toThrow(/authentication methods failed/);
    expect(verifier).toHaveBeenCalledTimes(1);
    expect(host.authAttempts).toBe(1);
  });

  it('an async verifier that never answers hits readyTimeout (fake timers)', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const host = new FakeSshHost({ hostname: 'lnx08' });
    installFakeSshTransport([host]);
    const p = sshRun('lnx08', { readyTimeout: 5000, hostVerifier: () => undefined }).catch((e) => e);
    await flush();
    jest.advanceTimersByTime(5000);
    const err = await p;
    expect(err.message).toBe('Timed out while waiting for handshake');
    expect(err.level).toBe('client-timeout');
    expect(host.authAttempts).toBe(0);
  });

  it('fakeSsh2ClientFactory serves adapters with an injectable client factory (no spy needed)', async () => {
    const host = new FakePhysicalHost({ hostname: 'lnx09' }).on(/^uname -s$/, { stdout: 'Linux\n' });
    const { factory, connects } = fakeSsh2ClientFactory([host]);
    const Ctor = function () {
      return factory();
    } as unknown as new () => Ssh2Client;
    await expect(sshRun('lnx09', {}, 'uname -s', Ctor)).resolves.toMatchObject({ stdout: 'Linux\n' });
    expect(connects).toHaveLength(1);
  });
});

describe('real ssh2 on loopback: the fake matches ssh2 1.x host key behaviour', () => {
  let server: Ssh2Server;
  let port: number;
  let authentications = 0;
  const hostKeys = ssh2Utils.generateKeyPairSync('ed25519');

  beforeAll(async () => {
    server = new Ssh2Server({ hostKeys: [hostKeys.private] }, (client) => {
      client.on('authentication', (ctx) => {
        authentications += 1;
        ctx.reject();
      });
      client.on('error', () => undefined);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  beforeEach(() => {
    authentications = 0;
  });

  const expectedBlob = () => {
    const parsed = ssh2Utils.parseKey(hostKeys.public);
    if (parsed instanceof Error) throw parsed;
    return (Array.isArray(parsed) ? parsed[0] : parsed).getPublicSSH();
  };

  it('real hostVerifier receives the raw public key blob (what fingerprintOf hashes)', async () => {
    const seen: Buffer[] = [];
    await sshRun('127.0.0.1', { port, hostVerifier: (k: Buffer) => (seen.push(k), true) }).catch(() => undefined);
    expect(seen).toHaveLength(1);
    expect(seen[0].equals(expectedBlob())).toBe(true);
    expect(fingerprintOf(seen[0])).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it.each([
    ['sync false', () => false],
    ['callback false', (_k: Buffer, verify: (ok: boolean) => void) => void setImmediate(() => verify(false))],
  ])('%s: real and fake emit the same error and never authenticate', async (_label, verifier) => {
    const real = await sshRun('127.0.0.1', { port, hostVerifier: verifier }).catch((e) => e);
    expect(authentications).toBe(0);

    const host = new FakeSshHost({ hostname: 'lnx-conf' });
    installFakeSshTransport([host]);
    const fake = await sshRun('lnx-conf', { hostVerifier: verifier }).catch((e) => e);
    jest.restoreAllMocks();

    expect({ message: fake.message, level: fake.level, fatal: fake.fatal }).toEqual({ message: real.message, level: real.level, fatal: real.fatal });
    expect(real.message).toBe('Host denied (verification failed)');
    expect(host.authAttempts).toBe(0);
  });
});

describe('sudo -n semantics', () => {
  afterEach(() => jest.restoreAllMocks());

  const DMI = 'System Information\n\tManufacturer: Fabrikam Servers Inc.\n\tProduct Name: FS-1100 Gen10\n';

  it.each([
    ['nopasswd', { stdout: DMI, stderr: '', code: 0 }],
    ['password-required', { stdout: '', stderr: 'sudo: a password is required\n', code: 1 }],
    ['absent', { stdout: '', stderr: 'bash: line 1: sudo: command not found\n', code: 127 }],
  ] as const)("single exec 'sudo -n dmidecode -t system' with sudo=%s", async (mode, expected) => {
    const host = new FakePhysicalHost({ hostname: 'lnx10', sudo: mode }).on(/^dmidecode -t system$/, { stdout: DMI });
    installFakeSshTransport([host]);
    const r = await sshRun('lnx10', {}, 'sudo -n dmidecode -t system');
    expect({ stdout: r.stdout, stderr: r.stderr, code: r.code }).toEqual(expected);
    expect(host.ranStatement('sudo -n dmidecode')).toBe(true);
  });

  it('nopasswd: a rule written for the full sudo command wins over the inner command', async () => {
    const host = new FakeSshHost({ hostname: 'lnx11', sudo: 'nopasswd' })
      .on(/^lvs/, { stdout: 'unprivileged' })
      .on(/^sudo -n lvs/, { json: { report: [{ lv: [] }] } });
    installFakeSshTransport([host]);
    const r = await sshRun('lnx11', {}, 'sudo -n lvs --reportformat json');
    expect(JSON.parse(r.stdout)).toEqual({ report: [{ lv: [] }] });
  });

  it('password-required refuses even when a rule would match (no password is ever sent)', async () => {
    const host = new FakeSshHost({ hostname: 'lnx12', sudo: 'password-required' }).on(/dmidecode/, { stdout: DMI });
    installFakeSshTransport([host]);
    const r = await sshRun('lnx12', {}, 'sudo -n dmidecode 2>&1');
    expect(r).toMatchObject({ stdout: 'sudo: a password is required\n', code: 1 });
  });

  it('without a sudo option the M0 behaviour is unchanged (rules see the full text)', async () => {
    const host = new FakeSshHost({ hostname: 'lnx13' }).on(/^sudo -n vgs/, { stdout: 'legacy' });
    installFakeSshTransport([host]);
    await expect(sshRun('lnx13', {}, 'sudo -n vgs')).resolves.toMatchObject({ stdout: 'legacy' });
  });

  it.each(['sudo dmidecode', 'sudo -n cat /etc/shadow', 'sudo -n systemctl stop sshd', 'sudo -S -n dmidecode'])(
    'the source-host guard blocks %s before sudo is simulated',
    async (cmd) => {
      const host = new FakePhysicalHost({ hostname: 'lnx14', sudo: 'nopasswd' }).on(/.*/, { stdout: 'never' });
      installFakeSshTransport([host]);
      await expect(sshRun('lnx14', {}, cmd)).rejects.toBeInstanceOf(ReadOnlyViolationError);
      expect(host.takeViolations()).toHaveLength(1);
      expect(host.statementLog).toEqual([]);
    },
  );
});
