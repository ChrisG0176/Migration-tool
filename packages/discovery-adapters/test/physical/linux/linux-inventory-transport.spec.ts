/**
 * LinuxInventoryAdapter: host key pinning (ADR-013), authentication, timeouts, target policy,
 * unsupported OS and testConnection(). Injected fake client only; no sockets, no DNS.
 */
import { createHash } from 'crypto';
import {
  DiscoveryAuthError, DiscoveryConnectionError, DiscoveryHostKeyMismatchError, DiscoveryTimeoutError, DiscoveryUnsupportedOsError,
} from '../../../src/errors';
import { sshHostKeyFingerprint } from '../../../src/adapters/linux-inventory.adapter';
import { FREEBSD, RHEL8, RHEL9, UBUNTU2204_NOSUDO, WINDOWS_OPENSSH } from './fixtures/hosts';
import { DEFAULT_HOST_KEY } from './helpers/fake-linux-client';
import { TEST_PASSWORD, makeAdapter } from './helpers/run';

const EXPECTED_FP = 'SHA256:' + createHash('sha256').update(DEFAULT_HOST_KEY).digest('base64').replace(/=+$/, '');

describe('LinuxInventoryAdapter transport', () => {
  describe('host key (ADR-013)', () => {
    it('computes the OpenSSH SHA256 fingerprint format (unpadded base64)', () => {
      expect(sshHostKeyFingerprint(DEFAULT_HOST_KEY)).toBe(EXPECTED_FP);
      expect(EXPECTED_FP).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    });

    it('trust on first use: no pin → connects and exposes the observed fingerprint', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { useSudo: false });
      expect(adapter.lastHostKeyFingerprint).toBeNull();
      await adapter.discover();
      expect(adapter.lastHostKeyFingerprint).toBe(EXPECTED_FP);
      expect(host.hostVerifierCalls).toBe(1);
    });

    it.each([EXPECTED_FP, EXPECTED_FP.slice('SHA256:'.length), EXPECTED_FP + '=', `  ${EXPECTED_FP} `])('accepts a matching pin (%s)', async (pin) => {
      const { adapter } = makeAdapter(RHEL8, { useSudo: false, expectedHostKeyFingerprint: pin });
      await expect(adapter.discover()).resolves.toMatchObject({ schemaVersion: 1 });
    });

    it('mismatch: aborts in the host verifier before authentication; no password offered, no command run', async () => {
      const { adapter, host } = makeAdapter(RHEL9, { expectedHostKeyFingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryHostKeyMismatchError);
      expect(err.errorType).toBe('host-key-mismatch');
      expect(err.observedFingerprint).toBe(EXPECTED_FP);
      expect(err.message).not.toContain(TEST_PASSWORD);
      expect(host.authAttempts).toEqual([]);
      expect(host.execCommands).toEqual([]);
      expect(adapter.lastHostKeyFingerprint).toBe(EXPECTED_FP);
    });

    it('the verifier is wired into the ssh2 connect config (runs during key exchange)', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { useSudo: false });
      await adapter.discover();
      const cfg = host.connectConfigs[0];
      expect(typeof cfg.hostVerifier).toBe('function');
      expect(cfg.hostHash).toBeUndefined(); // raw key → our own SHA256 formatting
      expect(cfg.host).toBe('10.20.30.40');
      expect(cfg.port).toBe(22);
    });
  });

  describe('authentication', () => {
    it('password credential: exactly one attempt, password method only; failure → DiscoveryAuthError without the secret', async () => {
      const { adapter, host } = makeAdapter(RHEL9, {}, { failure: 'auth' });
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryAuthError);
      expect(err.errorType).toBe('auth');
      expect(err.message).not.toContain(TEST_PASSWORD);
      expect(host.authAttempts).toHaveLength(1);
      expect(host.authAttempts[0].methods).toEqual(['password']);
      expect(host.connectConfigs[0].tryKeyboard).toBe(false);
    });

    it('private key credential: publickey only, the password is not sent even when present', async () => {
      const { adapter, host } = makeAdapter(RHEL8, {
        useSudo: false,
        credentials: { username: 'root', password: TEST_PASSWORD, privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic\n-----END OPENSSH PRIVATE KEY-----', passphrase: 'pp' },
      });
      await adapter.discover();
      expect(host.authAttempts[0]).toMatchObject({ methods: ['publickey'], password: undefined });
      expect(host.connectConfigs[0].passphrase).toBe('pp');
    });

    it('no secret configured → DiscoveryAuthError before connecting', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { credentials: { username: 'root' } });
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryAuthError);
      expect(host.clientsCreated).toBe(0);
    });
  });

  describe('timeouts and connection errors', () => {
    it('ssh2 handshake timeout → DiscoveryTimeoutError', async () => {
      const { adapter } = makeAdapter(RHEL9, {}, { failure: 'timeout' });
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryTimeoutError);
      expect(err.errorType).toBe('timeout');
    });

    it('server never answers → backstop timer gives DiscoveryTimeoutError', async () => {
      const { adapter } = makeAdapter(RHEL9, { connectTimeoutMs: 30 }, { failure: 'hang' });
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryTimeoutError);
    });

    it('a command batch that never finishes → DiscoveryTimeoutError and the client is closed', async () => {
      const { adapter, host } = makeAdapter(RHEL9, { commandTimeoutMs: 30 }, { failure: 'exec-hang' });
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryTimeoutError);
      expect(host.clientsEnded).toBe(1);
    });

    it('connection refused → DiscoveryConnectionError', async () => {
      const { adapter } = makeAdapter(RHEL9, {}, { failure: 'refused' });
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryConnectionError);
      expect(err.errorType).toBe('connection');
    });

    it('connection dropped during a batch → DiscoveryConnectionError', async () => {
      const { adapter } = makeAdapter(RHEL9, {}, { failure: 'drop-during-exec' });
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryConnectionError);
    });

    it('closes the client after a successful discovery', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { useSudo: false });
      await adapter.discover();
      expect(host.clientsCreated).toBe(1);
      expect(host.clientsEnded).toBe(1);
      expect(host.execCommands).toHaveLength(3); // probe, system, privileged
    });
  });

  describe('target policy (resolveAllowedTarget before connecting)', () => {
    it.each(['127.0.0.1', '169.254.169.254', 'localhost', '0.0.0.0'])('refuses %s without creating a client', async (addr) => {
      const { adapter, host } = makeAdapter(RHEL9, { host: addr });
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryConnectionError);
      expect(host.clientsCreated).toBe(0);
    });

    it('connects to the resolved IP of a host name', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { host: 'rhel8-app02.corp.example.com', useSudo: false, resolver: async () => ['10.20.31.12'] });
      await adapter.discover();
      expect(host.connectConfigs[0].host).toBe('10.20.31.12');
    });

    it('refuses a name that resolves to a forbidden address', async () => {
      const { adapter, host } = makeAdapter(RHEL8, { host: 'evil.example.com', resolver: async () => ['10.0.0.5', '169.254.169.254'] });
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryConnectionError);
      expect(host.clientsCreated).toBe(0);
    });
  });

  describe('unsupported OS', () => {
    it('uname -s other than Linux → DiscoveryUnsupportedOsError after the probe only', async () => {
      const { adapter, host } = makeAdapter(FREEBSD);
      const err = await adapter.discover().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryUnsupportedOsError);
      expect(err.errorType).toBe('unsupported-os');
      expect(err.message).toMatch(/FreeBSD/);
      expect(host.execCommands).toHaveLength(1);
    });

    it('a non-POSIX login shell (Windows OpenSSH) → DiscoveryUnsupportedOsError', async () => {
      const { adapter } = makeAdapter(WINDOWS_OPENSSH);
      await expect(adapter.discover()).rejects.toBeInstanceOf(DiscoveryUnsupportedOsError);
    });
  });

  describe('testConnection()', () => {
    it('returns identity, elevation via sudo -n and the host key fingerprint', async () => {
      const { adapter, host } = makeAdapter(RHEL9);
      await expect(adapter.testConnection()).resolves.toEqual({
        hostname: 'rhel9-db01', osName: 'Red Hat Enterprise Linux 9.3 (Plow)', elevated: true, hostKeyFingerprint: EXPECTED_FP,
      });
      expect(host.sections.map((s) => s.id)).toEqual(['uname', 'id', 'hostname', 'hostname_f', 'os_release', 'sudo_check']);
      expect(host.clientsEnded).toBe(1);
    });

    it('root → elevated without any sudo', async () => {
      const { adapter, host } = makeAdapter(RHEL8);
      await expect(adapter.testConnection()).resolves.toMatchObject({ elevated: true });
      expect(host.sections.some((s) => s.cmd.includes('sudo'))).toBe(false);
    });

    it('non-root: elevated=false without useSudo, and false when sudo asks for a password', async () => {
      await expect(makeAdapter(UBUNTU2204_NOSUDO, { useSudo: false }).adapter.testConnection()).resolves.toMatchObject({ elevated: false });
      await expect(makeAdapter(UBUNTU2204_NOSUDO, { useSudo: true }).adapter.testConnection()).resolves.toMatchObject({ elevated: false });
    });

    it('throws typed errors (host-key-mismatch carries the observed fingerprint)', async () => {
      const { adapter } = makeAdapter(RHEL9, { expectedHostKeyFingerprint: 'SHA256:wrong' });
      const err = await adapter.testConnection().catch((e) => e);
      expect(err).toBeInstanceOf(DiscoveryHostKeyMismatchError);
      expect(err.observedFingerprint).toBe(EXPECTED_FP);
      await expect(makeAdapter(RHEL9, {}, { failure: 'auth' }).adapter.testConnection()).rejects.toBeInstanceOf(DiscoveryAuthError);
      await expect(makeAdapter(FREEBSD).adapter.testConnection()).rejects.toBeInstanceOf(DiscoveryUnsupportedOsError);
    });
  });
});
