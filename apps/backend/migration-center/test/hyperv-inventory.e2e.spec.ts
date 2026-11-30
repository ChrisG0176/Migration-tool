// M1-06 end to end (fake-verified): register → discover with the REAL HyperVAdapter (eight
// read-only scripts, JSON validation) against a FakeHyperVHost scripted from the SYNTHETIC
// standalone-2022-local fixture (source role → the fake's read-only guard is active), through the
// adapter's injectable WinRM client factory → assert persisted rows; then re-discover with one VM
// removed → that VM is `missing` and every VM keeps its row id. The real-host guard
// (test/setup/no-real-hosts.ts) stays active: nothing leaves the process.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { HyperVAdapter, HYPERV_DISCOVERY_SCRIPT_ORDER, HYPERV_SCRIPTS, type WinRmClientFactory } from '@pwt-ms/discovery-adapters';
import type { HyperVDiscoveryResultV1 } from '@pwt-ms/types';
import { FakeHyperVHost } from '../../../../packages/discovery-adapters/test/fakes';
import { FAKE_SECRET, FIXTURE_DIR, PROJECT_ID, makeHarness } from './helpers/hyperv-harness';

interface Fixture {
  host: { hostname: string; addresses: string[] };
  outputs: Record<string, unknown>;
  expected: Omit<HyperVDiscoveryResultV1, 'rawOutputSha256'>;
}

const load = (name: string): Fixture => JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf-8')) as Fixture;

function fakeHostFor(fx: Fixture): FakeHyperVHost {
  const host = new FakeHyperVHost({
    hostname: fx.host.hostname, addresses: fx.host.addresses, failOnUnmatched: true,
    credentials: { username: 'svc-discovery', password: FAKE_SECRET },
  });
  for (const key of HYPERV_DISCOVERY_SCRIPT_ORDER) {
    const id = HYPERV_SCRIPTS[key].id;
    host.on(id, { stdout: JSON.stringify(fx.outputs[id]) });
  }
  return host;
}

/** Adapter whose every WinRM client talks to whichever fake host is current. */
function adapterFor(current: () => FakeHyperVHost): { adapter: HyperVAdapter; calls: Parameters<WinRmClientFactory>[0][] } {
  const calls: Parameters<WinRmClientFactory>[0][] = [];
  const factory: WinRmClientFactory = (opts) => {
    calls.push(opts);
    return current().client({ username: opts.username, password: opts.password, port: opts.port ?? 5986, timeoutMs: (opts.timeoutSeconds ?? 30) * 1000 });
  };
  return { adapter: new HyperVAdapter(factory), calls };
}

describe('Hyper-V inventory end to end with the real adapter and a fake read-only host (M1-06)', () => {
  it('register → discover → persisted rows; re-discover with a VM removed → missing, ids stable', async () => {
    const fx = load('standalone-2022-local');
    let fake = fakeHostFor(fx);
    const { adapter, calls } = adapterFor(() => fake);
    const h = makeHarness(adapter);

    const host = await h.register(fx.host.addresses[0]);
    const { runId } = await h.service.enqueueDiscovery(host.id, 'manual', { sub: 'user-eng-1' });
    expect(h.queue.add.mock.calls[0][1]).toEqual({ runId, hostId: host.id });
    const run1 = await h.service.runDiscovery(runId);

    // Connection: HTTPS 5986 with certificate verification, credentials from the in-process resolve.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ hostAddress: fx.host.addresses[0], scheme: 'https', port: 5986, verifyCert: true, username: 'svc-discovery', domain: 'LAB' });
    // Only the read-only discovery scripts reached the source host.
    expect(fake.violations).toEqual([]);
    expect(() => fake.assertOnlyReadOnlyCommands()).not.toThrow();
    expect(fake.executedCommands()).toHaveLength(HYPERV_DISCOVERY_SCRIPT_ORDER.length);

    expect(run1).toMatchObject({
      status: 'partial', vmCount: 6, scriptVersion: fx.expected.scriptVersion, schemaVersion: 1,
      rawOutputSha256: expect.stringMatching(/^[0-9a-f]{64}$/), warnings: fx.expected.warnings,
    });
    const stored = await h.service.getHost(host.id);
    expect(stored).toMatchObject({
      hostname: fx.expected.host.hostname, capabilities: fx.expected.host.capabilities, storagePools: fx.expected.host.storage,
      connectionStatus: 'ok', lastRunId: run1!.id,
    });
    expect(stored.discoveredAt).not.toBeNull();
    const vms1 = await h.service.listVms({ migrationProjectId: PROJECT_ID, presence: 'all' });
    expect(vms1.map((v) => v.vmName).sort()).toEqual(fx.expected.vms.map((v) => v.vmName).sort());
    for (const exp of fx.expected.vms) {
      const row = vms1.find((v) => v.vmId === exp.vmId)!;
      const detail = await h.service.getVm(row.id);
      expect(detail).toMatchObject({
        state: exp.state, replicationState: exp.replicationState, checkpointCount: exp.checkpointCount,
        firmware: exp.firmware, memoryMinimumGb: exp.memoryMinimumGb, memoryMaximumGb: exp.memoryMaximumGb,
        uptimeSeconds: exp.uptimeSeconds, guestOsName: exp.guestOsName, presence: 'present', lastRunId: run1!.id,
      });
      expect(detail.disks.map(({ id, ...d }) => (void id, d))).toEqual(exp.disks);
      expect(detail.nics.map(({ id, ...n }) => (void id, n))).toEqual(exp.nics);
    }
    expect((await h.service.listSwitches(host.id)).map((s) => s.name).sort()).toEqual(fx.expected.switches.map((s) => s.name).sort());
    expect(JSON.stringify(await h.service.getHostSnapshot(host.id))).not.toContain(FAKE_SECRET);

    // ── Second discovery: legacy01 is gone from the host ────────────────────
    const legacyId = '1b4e28ba-2fa1-4d3b-9a3c-000000000005';
    const fx2: Fixture = JSON.parse(JSON.stringify(fx));
    for (const key of ['vms', 'firmware', 'disks', 'nics'] as const) {
      const out = fx2.outputs[HYPERV_SCRIPTS[key].id] as { VMs: { VMId: string }[] };
      out.VMs = out.VMs.filter((v) => v.VMId !== legacyId);
    }
    const guest = fx2.outputs[HYPERV_SCRIPTS.guest.id] as { Kvp: { VMId: string }[] };
    guest.Kvp = guest.Kvp.filter((k) => k.VMId !== legacyId);
    fake = fakeHostFor(fx2);
    const run2 = await h.discover(host.id);

    expect(run2).toMatchObject({ vmCount: 5 });
    expect(run2!.rawOutputSha256).not.toBe(run1!.rawOutputSha256);
    const vms2 = await h.service.listVms({ hostId: host.id, presence: 'all' });
    expect(vms2).toHaveLength(6);
    for (const v of vms2) expect(v.id).toBe(vms1.find((x) => x.vmId === v.vmId)!.id);
    expect(vms2.find((v) => v.vmId === legacyId)).toMatchObject({ presence: 'missing', lastRunId: run2!.id });
    expect(await h.service.listVms({ hostId: host.id })).toHaveLength(5);
    expect(fake.violations).toEqual([]);
    expect(h.auditActions().filter((a) => a.startsWith('hyperv.discovery'))).toEqual([
      'hyperv.discovery.start:success', 'hyperv.discovery.finish:success',
      'hyperv.discovery.start:success', 'hyperv.discovery.finish:success',
    ]);
  });

  it('wrong password on the fake host → exactly one auth attempt, run failed (auth), host auth-failed, no inventory', async () => {
    const fx = load('standalone-2022-local');
    const fake = new FakeHyperVHost({ hostname: fx.host.hostname, addresses: fx.host.addresses, credentials: { username: 'svc-discovery', password: 'a-different-fake-password' } });
    const { adapter } = adapterFor(() => fake);
    const h = makeHarness(adapter);
    const host = await h.register(fx.host.addresses[0]);
    const run = await h.discover(host.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'auth' });
    expect(run!.errorMessage).not.toContain(FAKE_SECRET);
    expect(fake.authAttempts).toBe(1);
    expect(await h.service.getHost(host.id)).toMatchObject({ connectionStatus: 'auth-failed', discoveredAt: null, hostname: null });
    expect(h.db.rows('vms')).toHaveLength(0);
    // Auth-failed hosts are skipped by the scheduled re-sync (lockout).
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ enqueued: [], skippedAuthFailed: 1 });
  });

  it('test-connection against the fake host (real adapter) → ok and nothing but the read-only host script ran', async () => {
    const fx = load('cluster-node-2019-csv');
    const fake = fakeHostFor(fx);
    const { adapter } = adapterFor(() => fake);
    const h = makeHarness(adapter);
    const host = await h.register(fx.host.addresses[0]);
    expect(await h.service.testConnection(host.id, { sub: 'user-eng-1' })).toMatchObject({ ok: true, connectionStatus: 'ok', hostname: fx.expected.host.hostname });
    expect(fake.executedCommands()).toHaveLength(1);
    expect(fake.violations).toEqual([]);
  });
});
