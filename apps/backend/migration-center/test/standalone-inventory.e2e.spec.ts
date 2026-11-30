// M2-05 end to end (fake-verified): register → test-connection → discover → detail for a Windows and a
// Linux server, through the REAL WindowsInventoryAdapter / LinuxInventoryAdapter (read-only collectors,
// typed errors, target policy, ADR-013 host key check) with injected fake transports:
// - Windows: QA's read-only (source role) FakeWindowsPhysicalHost answering the SYNTHETIC M2-01 fixtures;
// - Linux: the M2-02 FakeLinuxHost (ssh2 event order: host key verified before any credential) with the
//   SYNTHETIC M2-02 fixtures, and QA's FakePhysicalHost for real password checking.
// DNS is an injected resolver. The real-host guard (test/setup/no-real-hosts.ts) stays active.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import { BadRequestException } from '@nestjs/common';
import { evaluatePhysical } from '@pwt-ms/assessment-rules';
import {
  LinuxInventoryAdapter, WindowsInventoryAdapter, WINDOWS_INVENTORY_SCRIPTS, WINDOWS_INVENTORY_SCRIPT_ORDER,
  sshHostKeyFingerprint, type SshClientFactory, type TargetResolver, type WinRmClientFactory,
} from '@pwt-ms/discovery-adapters';
import type { PhysicalAdapterFactory } from '../src/standalone-inventory/standalone-inventory.constants';
import { fakePhysicalHost, fakeSsh2ClientFactory, type FakeWindowsPhysicalHost } from '../../../../packages/discovery-adapters/test/fakes';
import { loadFixture, stdoutOf, type WindowsFixture } from '../../../../packages/discovery-adapters/test/physical/windows/helpers/fixtures';
import { FakeLinuxHost, type LinuxHostFixture } from '../../../../packages/discovery-adapters/test/physical/linux/helpers/fake-linux-client';
import { RHEL9, UBUNTU2204_NOSUDO } from '../../../../packages/discovery-adapters/test/physical/linux/fixtures/hosts';
import { ENGINEER, FAKE_SECRET, makeStandaloneHarness } from './helpers/standalone-harness';

const LINUX_IP = '10.20.30.40';

function windowsHost(fx: WindowsFixture, password = FAKE_SECRET): FakeWindowsPhysicalHost {
  return fakePhysicalHost({
    os: 'windows', hostname: `host-${fx.address}`, addresses: [fx.address], unmatched: 'fail-test',
    credentials: { username: 'svc-inventory', password },
    scripts: WINDOWS_INVENTORY_SCRIPT_ORDER.map((k) => [`# pwt-script-id: ${WINDOWS_INVENTORY_SCRIPTS[k].id}\n`, stdoutOf(fx, k)] as [string, string]),
  });
}

/** Adapter factory that builds the REAL adapters with whichever fake transport is current. */
function realAdapters(t: {
  windows?: () => FakeWindowsPhysicalHost;
  linux?: () => SshClientFactory;
  resolver?: TargetResolver;
}): { factory: PhysicalAdapterFactory; winCalls: Parameters<WinRmClientFactory>[0][]; built: { windows: number; linux: number } } {
  const winCalls: Parameters<WinRmClientFactory>[0][] = [];
  const built = { windows: 0, linux: 0 };
  const resolver: TargetResolver = t.resolver ?? (async (name) => { throw new Error(`fake resolver: no entry for ${name}`); });
  const winFactory: WinRmClientFactory = (opts) => {
    winCalls.push(opts);
    return t.windows!().client({ username: opts.username, password: opts.password, port: opts.port ?? 5986, timeoutMs: (opts.timeoutSeconds ?? 30) * 1000 });
  };
  return {
    winCalls,
    built,
    factory: {
      windows: (o) => { built.windows++; return new WindowsInventoryAdapter({ ...o, clientFactory: winFactory, resolver }); },
      linux: (o) => { built.linux++; return new LinuxInventoryAdapter({ ...o, clientFactory: t.linux!(), resolver }); },
    },
  };
}

describe('Physical server inventory end to end with the real adapters and fake read-only hosts (M2-05)', () => {
  it('Windows: register → test-connection → discover → detail; re-discovery keeps the id and replaces inventory; failure leaves it untouched', async () => {
    const fx = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    let host = windowsHost(fx);
    const { factory, winCalls } = realAdapters({ windows: () => host });
    const h = makeStandaloneHarness(factory);

    const s = await h.register('windows', fx.address);
    expect(await h.service.testConnection(s.id, ENGINEER)).toMatchObject({ ok: true, connectionStatus: 'ok', hostKeyFingerprint: null });
    expect(host.executedCommands()).toHaveLength(1); // only the read-only OS script

    const { runId } = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    expect(h.queue.add.mock.calls[0][1]).toEqual({ runId, serverId: s.id });
    expect(JSON.stringify(h.queue.add.mock.calls)).not.toContain(FAKE_SECRET);
    const run1 = await h.service.runDiscovery(runId);

    // Connection: HTTPS 5986 with certificate verification, credentials from the in-process resolve.
    expect(winCalls[winCalls.length - 1]).toMatchObject({ hostAddress: fx.address, scheme: 'https', port: 5986, verifyCert: true, username: 'svc-inventory', domain: 'CORP' });
    expect(host.violations).toEqual([]);
    expect(() => host.assertOnlyReadOnlyCommands()).not.toThrow();

    const detail = await h.service.getServerDetail(s.id);
    const inv = detail.inventory!;
    const findings = evaluatePhysical(inv);
    expect(run1).toMatchObject({
      status: 'succeeded',
      diskCount: inv.disks.length, findingsCount: findings.length, blockerCount: findings.filter((f) => f.severity === 'blocker').length,
      scriptVersion: inv.scriptVersion, schemaVersion: 1, rawOutputSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(detail).toMatchObject({
      id: s.id, osFamily: 'windows', connectionStatus: 'ok', lastRunId: run1!.id, lastErrorType: null,
      hostname: inv.os.hostname, osName: inv.os.name, bootMode: inv.firmware.bootMode, secureBootEnabled: inv.firmware.secureBootEnabled,
      tpmPresent: inv.firmware.tpmPresent, manufacturer: inv.hardware.manufacturer, serialNumber: inv.hardware.serialNumber,
      blockerCount: findings.filter((f) => f.severity === 'blocker').length,
    });
    expect(detail.findings).toEqual(findings);
    expect(inv.disks.length).toBeGreaterThan(0);
    expect(detail.ipAddresses.length).toBeGreaterThan(0);
    expect(detail.findings.find((f) => f.ruleId === 'physical.volume.encrypted')).toMatchObject({ result: 'warn' }); // BitLocker in this fixture

    // ── Re-discovery against a changed host: same id, inventory replaced ──
    const fx2 = loadFixture('ws2019-uefi-sb-tpm2-bitlocker');
    (fx2.outputs.os as { Cs: { DNSHostName: string } }).Cs.DNSHostName = 'RENAMED-HOST';
    host = windowsHost(fx2);
    const run2 = await h.discover(s.id);
    expect(run2!.rawOutputSha256).not.toBe(run1!.rawOutputSha256);
    const d2 = await h.service.getServerDetail(s.id);
    expect(h.db.rows('servers')).toHaveLength(1);
    expect(d2).toMatchObject({ id: s.id, hostname: 'RENAMED-HOST', lastRunId: run2!.id });

    // ── Failure (host now refuses our password) leaves inventory untouched, typed reason visible ──
    host = windowsHost(fx2, 'rotated-fake-password');
    const run3 = await h.discover(s.id);
    expect(run3).toMatchObject({ status: 'failed', errorType: 'auth' });
    expect(host.authAttempts).toBe(1);
    const d3 = await h.service.getServerDetail(s.id);
    expect(d3).toMatchObject({ connectionStatus: 'auth-failed', lastErrorType: 'auth', lastRunId: run2!.id, hostname: 'RENAMED-HOST' });
    expect(d3.inventory).toEqual(d2.inventory);
    expect(d3.lastErrorMessage).not.toContain(FAKE_SECRET);
    expect(JSON.stringify([h.db.rows('servers'), h.db.rows('runs'), h.audit.record.mock.calls])).not.toContain(FAKE_SECRET);
    // Auth-failed servers are skipped by the scheduled re-sync (lockout).
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ enqueued: [], skippedAuthFailed: 1 });
  });

  it('Windows: non-admin account → partial (insufficient-privileges warnings), values NULL rather than invented', async () => {
    const fx = loadFixture('ws2019-non-admin');
    const host = windowsHost(fx);
    const h = makeStandaloneHarness(realAdapters({ windows: () => host }).factory);
    const s = await h.register('windows', fx.address);
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'partial' });
    expect(run!.warnings.some((w) => w.reason === 'insufficient-privileges')).toBe(true);
    const d = await h.service.getServerDetail(s.id);
    expect(d.connectionStatus).toBe('ok');
    expect(d.findings.some((f) => f.ruleId === 'physical.inventory.incomplete' && f.result === 'unknown' && f.severity === 'warning')).toBe(true);
  });

  it('Windows: wrong password on the first contact → auth-failed, exactly one auth attempt, no inventory', async () => {
    const fx = loadFixture('ws2022-san-vlan');
    const host = windowsHost(fx, 'a-different-fake-password');
    const h = makeStandaloneHarness(realAdapters({ windows: () => host }).factory);
    const s = await h.register('windows', fx.address);
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'auth' });
    expect(host.authAttempts).toBe(1);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: 'auth-failed', inventory: null, discoveredAt: null, hostname: null });
  });

  it('Linux: test-connection pins the host key (TOFU, audited); discover with the pin; rotation → host-key-mismatch, no credential sent', async () => {
    const keyA = Buffer.from('ssh-ed25519 synthetic-host-key-A', 'utf8');
    const keyB = Buffer.from('ssh-ed25519 synthetic-host-key-B-rotated', 'utf8');
    let fake = new FakeLinuxHost(RHEL9, { hostKey: keyA });
    const { factory, built } = realAdapters({ linux: () => fake.factory });
    const h = makeStandaloneHarness(factory);
    const s = await h.register('linux', LINUX_IP, { useSudo: true });

    const t = await h.service.testConnection(s.id, ENGINEER);
    expect(t).toMatchObject({ ok: true, connectionStatus: 'ok', hostKeyFingerprint: sshHostKeyFingerprint(keyA), hostKeyPinned: true, elevated: true });
    expect((await h.service.getServerDetail(s.id)).sshHostKeySha256).toBe(sshHostKeyFingerprint(keyA));
    expect(h.auditCalls('physical.server.host-key-pinned')).toHaveLength(1);

    const run1 = await h.discover(s.id);
    expect(fake.connectConfigs[fake.connectConfigs.length - 1]).toMatchObject({ host: LINUX_IP, port: 22, username: 'svc-inventory' });
    expect(fake.readOnlyViolations).toEqual([]);
    expect(fake.sections.filter((x) => x.cmd.startsWith('sudo ')).every((x) => x.cmd.startsWith('sudo -n '))).toBe(true);
    const d1 = await h.service.getServerDetail(s.id);
    const inv = d1.inventory!;
    expect(run1).toMatchObject({ status: 'succeeded', diskCount: inv.disks.length });
    expect(d1).toMatchObject({
      osFamily: 'linux', connectionStatus: 'ok', hostname: inv.os.hostname, kernelVersion: inv.os.kernelVersion,
      hasLvm: true, bootMode: 'uefi', lastRunId: run1!.id, blockerCount: d1.findings.filter((f) => f.severity === 'blocker').length,
    });
    expect(h.db.row('servers', s.id)).toMatchObject({ osType: 'linux' });
    expect(h.auditCalls('physical.server.host-key-pinned')).toHaveLength(1); // already pinned: not re-pinned

    // ── Host key rotated (or someone redirected the address) ──
    fake = new FakeLinuxHost(RHEL9, { hostKey: keyB });
    const run2 = await h.discover(s.id);
    expect(run2).toMatchObject({ status: 'failed', errorType: 'host-key-mismatch' });
    expect(fake.hostVerifierCalls).toBe(1);
    expect(fake.authAttempts).toEqual([]); // aborted before authentication: no credential sent
    expect(fake.execCommands).toEqual([]);
    const d2 = await h.service.getServerDetail(s.id);
    expect(d2).toMatchObject({ connectionStatus: 'host-key-mismatch', sshHostKeySha256: sshHostKeyFingerprint(keyA), lastRunId: run1!.id });
    expect(d2.lastErrorMessage).toContain(sshHostKeyFingerprint(keyB));
    expect(d2.inventory).toEqual(d1.inventory);
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ enqueued: [], skippedHostKeyMismatch: 1 });
    expect(built.linux).toBe(3);
  });

  it('Linux: no sudo rights → partial with insufficient-privileges warnings; never a failure', async () => {
    const fake = new FakeLinuxHost(UBUNTU2204_NOSUDO as LinuxHostFixture);
    const h = makeStandaloneHarness(realAdapters({ linux: () => fake.factory }).factory);
    const s = await h.register('linux', LINUX_IP, { useSudo: true });
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'partial' });
    expect(run!.warnings.some((w) => w.reason === 'insufficient-privileges')).toBe(true);
    expect(fake.sections.filter((x) => x.cmd.startsWith('sudo ')).every((x) => x.cmd.startsWith('sudo -n '))).toBe(true);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: 'ok', lastErrorType: null });
  });

  it('Linux: wrong password → auth-failed with exactly one auth attempt (QA FakePhysicalHost)', async () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx01', addresses: [LINUX_IP], credentials: { username: 'svc-inventory', password: 'another-fake-password' } });
    const transport = fakeSsh2ClientFactory([host]);
    const h = makeStandaloneHarness(realAdapters({ linux: () => transport.factory as unknown as SshClientFactory }).factory);
    const s = await h.register('linux', LINUX_IP);
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'auth' });
    expect(host.authAttempts).toBe(1);
    expect(transport.connects).toHaveLength(1);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: 'auth-failed', inventory: null, sshHostKeySha256: null });
    expect(run!.errorMessage).not.toContain(FAKE_SECRET);
  });

  it('target policy: 127.0.0.1 / 169.254.169.254 → 400 at registration; a name resolving to the metadata address → unreachable, no client built', async () => {
    const fake = new FakeLinuxHost(RHEL9);
    const { factory } = realAdapters({ linux: () => fake.factory, resolver: async () => ['169.254.169.254'] });
    const h = makeStandaloneHarness(factory);
    await expect(h.register('linux', '127.0.0.1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.register('linux', '169.254.169.254')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.register('windows', '169.254.169.254')).rejects.toBeInstanceOf(BadRequestException);

    const s = await h.register('linux', 'evil.lab.example.test');
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'connection' });
    expect(run!.errorMessage).toContain('policy');
    expect(fake.clientsCreated).toBe(0);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: 'unreachable' });
  });
});
