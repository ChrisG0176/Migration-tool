/**
 * M1-02: HyperVAdapter.discover() against fake Hyper-V hosts (read-only source role) scripted
 * from SYNTHETIC fixtures (test/hyperv/fixtures; replaced by sanitised lab recordings in M1-08).
 */
import type { HyperVDiscoveryResultV1 } from '@pwt-ms/types';
import {
  HyperVAdapter,
  HYPERV_DISCOVERY_SCRIPT_ORDER,
  HYPERV_SCRIPTS,
  WinRmClientFactory,
} from '../../src/adapters/hyperv.adapter';
import {
  DiscoveryAuthError,
  DiscoveryConnectionError,
  DiscoveryHyperVRoleMissingError,
  DiscoveryParseError,
  DiscoveryRemoteScriptError,
  DiscoveryTimeoutError,
  discoveryErrorTypeOf,
} from '../../src/errors';
import { WinRmConnectOptions } from '../../src/winrm/winrm-client';
import { FakeHyperVHost, installFakeWinRmClients, installFakeWsmanTransport } from '../fakes';
import { expectedSha, fixtureHost, fixtureNames, loadFixture, stdoutOf } from './helpers/fixtures';

const CREDS = { username: 'svc-discovery', password: 'fake-only-Pa55word!', domain: 'LAB' };

/** Factory seam: every client the adapter asks for talks to `host`; options are recorded. */
function factoryFor(host: FakeHyperVHost): { factory: WinRmClientFactory; calls: WinRmConnectOptions[] } {
  const calls: WinRmConnectOptions[] = [];
  const factory: WinRmClientFactory = (opts) => {
    calls.push(opts);
    return host.client({ username: opts.username, password: opts.password, port: opts.port ?? 5986, timeoutMs: (opts.timeoutSeconds ?? 30) * 1000 });
  };
  return { factory, calls };
}

afterEach(() => jest.restoreAllMocks());

describe('HyperVAdapter.discover() — fixtures (synthetic)', () => {
  it('has the expected fixture set, each marked synthetic', () => {
    expect(fixtureNames().sort()).toEqual(['cluster-node-2019-csv', 'standalone-2022-local', 'workgroup-2019-smb-empty']);
    for (const n of fixtureNames()) expect(loadFixture(n)._fixture).toBe('synthetic — replace with sanitised lab recording in M1-08');
  });

  it.each(fixtureNames())('%s: result deep-equals the expected contract object', async (name) => {
    const fx = loadFixture(name);
    const host = fixtureHost(fx);
    const { factory, calls } = factoryFor(host);

    const result: HyperVDiscoveryResultV1 = await new HyperVAdapter(factory).discover(fx.host.addresses[0], CREDS);

    expect(result).toEqual({ ...fx.expected, rawOutputSha256: expectedSha(fx) });
    expect(result.rawOutputSha256).toMatch(/^[0-9a-f]{64}$/);

    // One client, HTTPS 5986 with certificate verification by default.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ hostAddress: fx.host.addresses[0], scheme: 'https', port: 5986, verifyCert: true, timeoutSeconds: 30 });

    // Exactly the eight scripts, in order; all read-only on a source-role host (guard active).
    const ran = host.executedCommands();
    expect(ran).toHaveLength(HYPERV_DISCOVERY_SCRIPT_ORDER.length);
    HYPERV_DISCOVERY_SCRIPT_ORDER.forEach((k, i) => expect(ran[i].startsWith(`# pwt-script-id: ${HYPERV_SCRIPTS[k].id}\n`)).toBe(true));
    expect(host.role).toBe('source');
    expect(host.readOnly).toBe(true);
    expect(host.violations).toEqual([]);
    expect(() => host.assertOnlyReadOnlyCommands()).not.toThrow();
  });

  it('returns null — never a default — for values the host did not report', async () => {
    const fx = loadFixture('workgroup-2019-smb-empty');
    const r = await new HyperVAdapter(factoryFor(fixtureHost(fx)).factory).discover('192.168.50.10', CREDS);
    expect(r.host.fqdn).toBeNull();
    expect(r.host.capabilities.defaultVmConfigVersion).toBeNull();
    expect(r.host.storage.find((s) => s.type === 'SMB')).toEqual({ name: '\\\\fs01\\hyperv$', path: '\\\\fs01\\hyperv$', type: 'SMB', totalGb: null, freeGb: null });
    expect(r.warnings.map((w) => w.scope)).toEqual(['host', 'host']);
  });

  it('does not infer guest support for an unrecognised host OS caption', async () => {
    const fx = loadFixture('standalone-2022-local');
    const outputs = JSON.parse(JSON.stringify(fx.outputs)) as typeof fx.outputs;
    (outputs[HYPERV_SCRIPTS.host.id] as { OperatingSystem: { Caption: string } }).OperatingSystem.Caption = 'Microsoft Windows Server 2008 R2';
    const patched = { ...fx, outputs };
    const result = await new HyperVAdapter(factoryFor(fixtureHost(patched)).factory).discover('10.0.0.11', CREDS);
    expect(result.host.capabilities.supportedGuestOs).toBeNull();
  });

  it('per-VM problems become warnings (run is partial), not failures', async () => {
    const fx = loadFixture('standalone-2022-local');
    const r = await new HyperVAdapter(factoryFor(fixtureHost(fx)).factory).discover('10.0.0.11', CREDS);
    expect(r.vms).toHaveLength(6);
    const file01 = r.vms.find((v) => v.vmName === 'file01')!;
    expect(file01.disks[1]).toMatchObject({ format: 'Unknown', vhdType: 'Unknown', virtualSizeGb: null });
    expect(r.warnings).toContainEqual(expect.objectContaining({ scope: 'disk', ref: '\\\\nas01\\vmdata\\file01-data.vhdx' }));
  });

  it('contract amendment: failed Get-VMSnapshot → checkpointCount null + warning (never 0)', async () => {
    const fx = loadFixture('cluster-node-2019-csv');
    const r = await new HyperVAdapter(factoryFor(fixtureHost(fx)).factory).discover('10.10.0.21', CREDS);
    const ws12 = r.vms.find((v) => v.vmName === 'ws12')!;
    expect(ws12.checkpointCount).toBeNull();
    expect(r.warnings).toContainEqual({ scope: 'vm', ref: ws12.vmId, message: 'ws12: checkpoint count could not be read; reported as null' });
    expect(r.vms.find((v) => v.vmName === 'dc01')!.checkpointCount).toBe(0);
  });

  it("contract amendment: unmapped VM state / replication mode → 'unknown' + warning (no 'stopped'/'not-replicating' fallback)", async () => {
    const fx = loadFixture('cluster-node-2019-csv');
    const vmsOut = JSON.parse(JSON.stringify(fx.outputs[HYPERV_SCRIPTS.vms.id])) as { VMs: Record<string, unknown>[] };
    vmsOut.VMs[0].State = 'Other';
    vmsOut.VMs[0].ReplicationMode = 'SomethingNew';
    vmsOut.VMs[1].ReplicationMode = null;
    const patched = { ...fx, outputs: { ...fx.outputs, [HYPERV_SCRIPTS.vms.id]: vmsOut } };
    const r = await new HyperVAdapter(factoryFor(fixtureHost(patched)).factory).discover('10.10.0.21', CREDS);
    const [dc01, ws12] = r.vms;
    expect(dc01).toMatchObject({ vmName: 'dc01', state: 'unknown', replicationState: 'unknown' });
    expect(ws12).toMatchObject({ vmName: 'ws12', state: 'off', replicationState: 'unknown' });
    const msgs = r.warnings.filter((w) => w.scope === 'vm').map((w) => w.message);
    expect(msgs).toEqual(expect.arrayContaining([
      "dc01: VM state 'Other' is not recognised; reported as 'unknown'",
      "dc01: replication mode 'SomethingNew' is not recognised; reported as 'unknown'",
      "ws12: replication mode 'null' is not recognised; reported as 'unknown'",
    ]));
    expect(r.vms.some((v) => v.state === 'stopped')).toBe(false);
  });

  it('runs through the default factory (WinRmClient.fromCredentials) with installFakeWinRmClients', async () => {
    const fx = loadFixture('cluster-node-2019-csv');
    const host = fixtureHost(fx);
    const handle = installFakeWinRmClients([host]);
    const r = await new HyperVAdapter().discover('10.10.0.21', { ...CREDS, winrmScheme: 'http', winrmPort: 5985 });
    expect(r.host.clusterName).toBe('HVCLUSTER01');
    expect(handle.clients).toHaveLength(1);
    expect(handle.clients[0].options.port).toBe(5985);
  });

  it('end to end with the REAL WinRmClient (NTLM over the WS-Man fake, -EncodedCommand)', async () => {
    const fx = loadFixture('standalone-2022-local');
    const host = fixtureHost(fx);
    const transport = installFakeWsmanTransport([host]);
    const r = await new HyperVAdapter().discover('10.0.0.11', CREDS);
    expect(r).toEqual({ ...fx.expected, rawOutputSha256: expectedSha(fx) });
    expect(transport.requests.every((x) => x.scheme === 'https' && x.port === 5986)).toBe(true);
    expect(transport.requests.filter((x) => x.authScheme === 'ntlm-authenticate' && x.action.endsWith('/Command'))).toHaveLength(8);
    expect(host.violations).toEqual([]);
  });
});

describe('HyperVAdapter.discover() — typed failures', () => {
  it('auth failure → DiscoveryAuthError (errorType auth) after exactly one attempt, no script runs', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local')).failAlways('auth');
    installFakeWinRmClients([host]);
    const err = await new HyperVAdapter().discover('10.0.0.11', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(discoveryErrorTypeOf(err)).toBe('auth');
    expect(host.authAttempts).toBe(1);
    expect(host.executedCommands()).toEqual([]);
  });

  it('auth failure with the real client and a wrong password → exactly one attempt (Basic over https, default retries)', async () => {
    // The WS-Man fake verifies passwords only for Basic; use the real client with Basic via the factory seam.
    const { WinRmClient } = await import('../../src/winrm/winrm-client');
    const host = new FakeHyperVHost({ hostname: 'hv-pw', credentials: { username: 'svc-discovery', password: 'right' } });
    installFakeWsmanTransport([host]);
    const factory: WinRmClientFactory = (o) =>
      new WinRmClient({ host: o.hostAddress, username: o.username, password: o.password, auth: 'basic', retryDelayMs: 0 });
    const err = await new HyperVAdapter(factory).discover('hv-pw', { username: 'svc-discovery', password: 'wrong-secret' }).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(err.message).not.toContain('wrong-secret');
    expect(host.authAttempts).toBe(1);
    expect(host.executedCommands()).toEqual([]);
  });

  it('host without Hyper-V (module missing, reported by the host script) → hyperv-role-missing, stops after the first script', async () => {
    const host = new FakeHyperVHost({ hostname: 'srv01', failOnUnmatched: true }).onJson(HYPERV_SCRIPTS.host.id, {
      Script: 'hyperv.host',
      HyperV: { Available: false, Reason: 'Hyper-V PowerShell module (Get-VMHost) not found' },
    });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('srv01', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryHyperVRoleMissingError);
    expect(discoveryErrorTypeOf(err)).toBe('hyperv-role-missing');
    expect(err.message).toBe('Hyper-V role/module not available on srv01: Hyper-V PowerShell module (Get-VMHost) not found');
    expect(host.executedCommands()).toHaveLength(1);
  });

  it('Get-VMHost access denied (account not in Hyper-V Administrators) → auth, not role-missing', async () => {
    // Shape observed on a real Windows 11 Hyper-V machine with a non-elevated account (CIM AccessDenied inner exception).
    const host = new FakeHyperVHost({ hostname: 'hv-noadmin' }).onJson(HYPERV_SCRIPTS.host.id, {
      Script: 'hyperv.host',
      HyperV: { Available: false, AccessDenied: true, Reason: 'You do not have the required permission to complete this task.' },
    });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('hv-noadmin', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(discoveryErrorTypeOf(err)).toBe('auth');
    expect(err.message).toMatch(/Hyper-V Administrators/);
    expect(host.executedCommands()).toHaveLength(1);
  });

  it('host without Hyper-V (cmdlet not recognized, non-zero exit) → hyperv-role-missing', async () => {
    const host = new FakeHyperVHost({ hostname: 'srv02' }).on(HYPERV_SCRIPTS.host.id, {
      exitCode: 1,
      stderr: "Get-VMHost : The term 'Get-VMHost' is not recognized as the name of a cmdlet\r\nAt line:3 char:5\r\n+ try{$h=Get-VMHost}",
    });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('srv02', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryHyperVRoleMissingError);
    expect(err.message).not.toContain('try{');
  });

  it('malformed JSON → DiscoveryParseError (errorType parse), message has no output or script text', async () => {
    const fx = loadFixture('standalone-2022-local');
    const host = fixtureHost(fx).on(HYPERV_SCRIPTS.vms.id, { stdout: '{"Script":"hyperv.vms","VMs":[{"VMId":' });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('10.0.0.11', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryParseError);
    expect(discoveryErrorTypeOf(err)).toBe('parse');
    expect(err.message).toMatch(/^Script hyperv\.vms: output is not valid JSON \(\d+ bytes\)$/);
  });

  it.each([
    ['a wrong type', HYPERV_SCRIPTS.vms.id, (o: any) => { o.VMs[0].ProcessorCount = '2'; }, /VMs\[0\]\.ProcessorCount is not a number/],
    ['a missing VMId', HYPERV_SCRIPTS.disks.id, (o: any) => { delete o.VMs[0].VMId; }, /VMs\[0\]\.VMId is not a string/],
    ['an unknown switch type', HYPERV_SCRIPTS.switches.id, (o: any) => { o.Switches[0].SwitchType = 2; }, /SwitchType is not a string/],
    ['an invalid generation', HYPERV_SCRIPTS.vms.id, (o: any) => { o.VMs[0].Generation = 3; }, /Generation is not 1 or 2/],
    ['output of another script', HYPERV_SCRIPTS.storage.id, (o: any) => { o.Script = 'hyperv.host'; }, /belongs to 'hyperv\.host'/],
    ['empty output', HYPERV_SCRIPTS.nics.id, null, /empty output/],
  ])('schema violation (%s) → parse', async (_label, id, mutate, msg) => {
    const fx = loadFixture('standalone-2022-local');
    const out = JSON.parse(stdoutOf(fx, id));
    if (mutate) mutate(out);
    const host = fixtureHost(fx).on(id, { stdout: mutate ? JSON.stringify(out) : '   ' });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('10.0.0.11', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryParseError);
    expect(err.message).toMatch(msg);
  });

  it('timeout → DiscoveryTimeoutError (errorType timeout)', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local')).failNext('timeout');
    installFakeWinRmClients([host]);
    const err = await new HyperVAdapter().discover('10.0.0.11', { ...CREDS, timeout: 12 }).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryTimeoutError);
    expect(discoveryErrorTypeOf(err)).toBe('timeout');
    expect(err.timeoutMs).toBe(12000);
  });

  it('timeout in the middle of a script (rule-level) → timeout, inventory not returned', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local')).on(HYPERV_SCRIPTS.disks.id, { fail: 'timeout' });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('10.0.0.11', CREDS).catch((e) => e);
    expect(discoveryErrorTypeOf(err)).toBe('timeout');
  });

  it('connection refused → DiscoveryConnectionError (errorType connection)', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local')).failAlways('connection-refused');
    installFakeWinRmClients([host]);
    const err = await new HyperVAdapter().discover('10.0.0.11', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toBe('connect ECONNREFUSED hv01.lab.example:5986');
  });

  it('non-zero exit with CLIXML stderr → DiscoveryRemoteScriptError with a short, script-free message', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local')).on(HYPERV_SCRIPTS.nics.id, {
      exitCode: 1,
      stderr:
        '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
        '<S S="Error">Get-VM : You do not have the required permission to complete this task._x000D__x000A_</S>' +
        '<S S="Error">+ $o=@(foreach($v in @(Get-VM)){$id=[string]$v.VMId_x000D__x000A_</S></Objs>',
    });
    const err = await new HyperVAdapter(factoryFor(host).factory).discover('10.0.0.11', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryRemoteScriptError);
    expect(discoveryErrorTypeOf(err)).toBe('remote-script');
    expect(err.message).toBe('PowerShell exited 1: Get-VM : You do not have the required permission to complete this task. [script hyperv.vm-nics]');
    expect(err.scriptId).toBe('hyperv.vm-nics');
    expect(err.exitCode).toBe(1);
  });

  it('never puts the password into an error message (client error echoing it is redacted)', async () => {
    const factory: WinRmClientFactory = () => ({
      executePowerShell: async () => {
        throw new Error(`connect failed for svc-discovery:${CREDS.password}@host`);
      },
    });
    const err = await new HyperVAdapter(factory).discover('h', CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).not.toContain(CREDS.password);
    expect(err.message).toContain('***');
  });

  it('closes the client after success and after failure', async () => {
    const close = jest.fn();
    const ok = fixtureHost(loadFixture('workgroup-2019-smb-empty'));
    const mk = (h: FakeHyperVHost): WinRmClientFactory => () => {
      const c = h.client();
      return { executePowerShell: (s: string) => c.executePowerShell(s), close };
    };
    await new HyperVAdapter(mk(ok)).discover('192.168.50.10', CREDS);
    await new HyperVAdapter(mk(new FakeHyperVHost({ hostname: 'x' }).failAlways('auth'))).discover('x', CREDS).catch(() => undefined);
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe('HyperVAdapter.testConnection()', () => {
  it('ok with hostname and Hyper-V version', async () => {
    const host = fixtureHost(loadFixture('standalone-2022-local'));
    await expect(new HyperVAdapter(factoryFor(host).factory).testConnection('10.0.0.11', CREDS)).resolves.toEqual({
      ok: true, hostname: 'hv01', hypervVersion: '10.0.20348.2849',
    });
    expect(host.executedCommands()).toHaveLength(1);
  });

  it.each([
    ['auth', 'auth'],
    ['timeout', 'timeout'],
    ['connection-refused', 'connection'],
  ] as const)('%s → { ok: false, errorType: %s }', async (kind, errorType) => {
    const host = new FakeHyperVHost({ hostname: 'hv' }).failAlways(kind);
    const r = await new HyperVAdapter(factoryFor(host).factory).testConnection('hv', CREDS);
    expect(r).toMatchObject({ ok: false, errorType });
  });

  it('host without Hyper-V → { ok: false, errorType: hyperv-role-missing }', async () => {
    const host = new FakeHyperVHost({ hostname: 'srv' }).onJson(HYPERV_SCRIPTS.host.id, { Script: 'hyperv.host', HyperV: { Available: false, Reason: 'x' } });
    await expect(new HyperVAdapter(factoryFor(host).factory).testConnection('srv', CREDS)).resolves.toMatchObject({ ok: false, errorType: 'hyperv-role-missing' });
  });
});
