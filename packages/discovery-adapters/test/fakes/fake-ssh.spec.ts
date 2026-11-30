/**
 * Self-tests for FakeSshHost / FakePhysicalHost (M0-08). Output strings are SYNTHETIC.
 */
import { Client as Ssh2Client } from 'ssh2';
import { SshAdapter } from '../../src/adapters/ssh.adapter';
import { DiscoveryConnectionError, DiscoveryTimeoutError } from '../../src/errors';
import { FakePhysicalHost, FakeSshHost, ReadOnlyViolationError, installFakeSshTransport } from './index';

const SSH_ADAPTER_CMD = /^uname -a; hostname -f; ip addr show/;

function linuxHost(extra: Partial<ConstructorParameters<typeof FakeSshHost>[0]> = {}): FakePhysicalHost {
  return new FakePhysicalHost({ hostname: 'srv-lnx01.lab.test', addresses: ['10.0.1.21'], ...extra }).on(SSH_ADAPTER_CMD, {
    stdout: 'Linux srv-lnx01 5.14.0-427.el9.x86_64 #1 SMP x86_64 GNU/Linux\nsrv-lnx01.lab.test\n10.0.1.21\n',
  });
}

/** Runs one command over the (fake) ssh2 Client and collects what an adapter would see. */
function sshExec(host: string, command: string, cfg: Record<string, unknown> = {}) {
  return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
    const conn = new Ssh2Client();
    conn.on('error', reject);
    conn.on('ready', () => {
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
          resolve({ stdout, stderr, code });
        });
      });
    });
    conn.connect({ host, port: 22, username: 'root', password: 'fake-only', ...cfg });
  });
}

describe('FakeSshHost / FakePhysicalHost (ssh2 transport fake)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('drives SshAdapter.discover unmodified', async () => {
    const host = linuxHost();
    const transport = installFakeSshTransport([host]);

    const asset = await new SshAdapter('10.0.1.21', { username: 'svc', password: 'fake-only' }).discover();

    expect(asset).toMatchObject({ hostname: 'srv-lnx01.lab.test', ipAddress: '10.0.1.21' });
    expect(asset.sysDescr).toMatch(/^Linux srv-lnx01/);
    expect(host.executedCommands()).toHaveLength(1);
    expect(host.ran(SSH_ADAPTER_CMD)).toBe(true);
    expect(() => host.assertOnlyReadOnlyCommands()).not.toThrow();
    expect(transport.connects).toEqual([{ host: '10.0.1.21', port: 22, username: 'svc', auth: 'password' }]);
    expect(JSON.stringify(transport.connects)).not.toContain('fake-only'); // no secrets in the log
  });

  it('returns non-zero exit code and stderr on the channel', async () => {
    const host = new FakeSshHost({ hostname: 'lnx02' }).on(/^dmidecode/, { exitCode: 1, stderr: '/dev/mem: Permission denied' });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx02', 'dmidecode -t system')).resolves.toEqual({ stdout: '', stderr: '/dev/mem: Permission denied', code: 1 });
  });

  it('serves JSON output for lsblk-style commands', async () => {
    const host = new FakeSshHost({ hostname: 'lnx03' }).onJson(/^lsblk -J/, { blockdevices: [{ name: 'sda', size: 107374182400 }] });
    installFakeSshTransport([host]);
    const { stdout, code } = await sshExec('lnx03', 'lsblk -J -b -o NAME,SIZE');
    expect(code).toBe(0);
    expect(JSON.parse(stdout).blockdevices[0].name).toBe('sda');
  });

  it.each([
    ['auth', /All configured authentication methods failed/, 'client-authentication'],
    ['timeout', /Timed out while waiting for handshake/, 'client-timeout'],
    ['connection-refused', /connect ECONNREFUSED lnx04:22/, 'client-socket'],
  ] as const)('simulates %s with ssh2-shaped errors', async (kind, msg, level) => {
    const host = new FakeSshHost({ hostname: 'lnx04' }).on(/.*/, { stdout: 'x' }).failNext(kind);
    installFakeSshTransport([host]);
    const err = await sshExec('lnx04', 'uname -a').catch((e) => e);
    expect(err.message).toMatch(msg);
    expect(err.level).toBe(level);
    // Consumed: next connection works.
    await expect(sshExec('lnx04', 'uname -a')).resolves.toMatchObject({ stdout: 'x' });
    // M2: authAttempts counts credentials actually offered; socket/handshake failures happen before auth.
    expect(host.authAttempts).toBe(kind === 'auth' ? 2 : 1);
    expect(host.transportRequests).toBe(2);
  });

  it('SshAdapter maps a transport failure to DiscoveryConnectionError', async () => {
    const host = linuxHost().failAlways('auth');
    installFakeSshTransport([host]);
    const err = await new SshAdapter('srv-lnx01.lab.test', { username: 'svc', password: 'x' }).discover().catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toMatch(/authentication methods failed/);
  });

  it("'hang' never becomes ready, so the adapter's own timeout fires (fake timers)", async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const host = linuxHost().failNext('hang');
    installFakeSshTransport([host]);
    const p = new SshAdapter('10.0.1.21', { username: 'svc', password: 'x', timeout: 15000 }).discover();
    await new Promise((r) => setImmediate(r));
    jest.advanceTimersByTime(15000);
    await expect(p).rejects.toBeInstanceOf(DiscoveryTimeoutError);
  });

  it('rejects wrong credentials and accepts the configured key', async () => {
    const host = new FakeSshHost({ hostname: 'lnx05', credentials: { username: 'svc', privateKey: 'KEY-A' } }).on(/^id$/, { stdout: 'uid=1001(svc)' });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx05', 'id', { username: 'svc', password: 'guess' })).rejects.toThrow(/authentication methods failed/);
    await expect(sshExec('lnx05', 'id', { username: 'svc', password: undefined, privateKey: 'KEY-A' })).resolves.toMatchObject({ code: 0 });
  });

  it('refuses unknown hosts with ECONNREFUSED (never a real connection)', async () => {
    const transport = installFakeSshTransport([linuxHost()]);
    await expect(sshExec('10.255.255.1', 'uname -a')).rejects.toThrow(/ECONNREFUSED 10\.255\.255\.1:22/);
    expect(transport.connects[0].host).toBe('10.255.255.1');
  });

  describe('source-host read-only guard', () => {
    it.each([
      'rm -rf /var/lib/mysql',
      'sudo rm -f /etc/fstab',
      'dd if=/dev/zero of=/dev/sda bs=1M count=1',
      'mkfs.ext4 /dev/sdb1',
      'shutdown -h now',
      'sudo reboot',
      'poweroff',
      'halt -p',
      'init 0',
      'systemctl stop sshd',
      'systemctl disable --now firewalld',
      'systemctl poweroff',
      'service nginx stop',
      'kill -9 1234',
      'lvremove -f vg0/data',
      'lvcreate -s -n snap -L 1G vg0/root',
      'wipefs -a /dev/sdb',
      'parted /dev/sda rm 1',
      'echo b > /proc/sysrq-trigger',
      'cat /etc/os-release > /tmp/x',
      'sed -i s/a/b/ /etc/hosts',
      'hostname newname',
      'ip link set eth0 down',
      'umount /data',
      'lsblk -J; rm -rf /tmp/x',
      'uname -a && $(rm -rf /)',
      'bash -c "rm -rf /"',
      'apt-get install -y foo',
    ])('blocks %s and fails the test unless acknowledged', async (command) => {
      const host = new FakeSshHost({ hostname: 'lnx-src' }).on(/.*/, { stdout: 'never' });
      installFakeSshTransport([host]);
      const err = await sshExec('lnx-src', command).catch((e) => e);
      expect(err).toBeInstanceOf(ReadOnlyViolationError);
      expect(host.executedCommands()).toEqual([]);
      expect(host.takeViolations()).toHaveLength(1);
    });

    it('a staging host (not source) may receive writes; they are logged', async () => {
      const staging = new FakeSshHost({ hostname: 'staging01', role: 'staging' }).on(/^qemu-img convert/, { stdout: '' });
      installFakeSshTransport([staging]);
      await expect(sshExec('staging01', 'qemu-img convert -O vhdx /in.raw /out.vhdx')).resolves.toMatchObject({ code: 0 });
      expect(staging.ran(/^qemu-img convert/)).toBe(true);
    });
  });
});
