/**
 * Self-tests for FakeWinRmHost / FakeHyperVHost (M0-08).
 *
 * Fixture data below is SYNTHETIC (hand-written to match the adapter's ConvertTo-Json shapes).
 * Recorded, sanitised lab fixtures arrive with M1-02.
 */
import { HyperVAdapter } from '../../src/adapters/hyperv.adapter';
import { DiscoveryAuthError, DiscoveryConnectionError, DiscoveryTimeoutError } from '../../src/errors';
import { WinRmClient, encodePowerShellArguments } from '../../src/winrm/winrm-client';
import {
  FakeHyperVHost,
  FakeWinRmHost,
  ReadOnlyViolationError,
  installFakeWinRmClients,
  installFakeWsmanTransport,
  parseWsmanCommandScript,
} from './index';
import { fixtureHost, loadFixture } from '../hyperv/helpers/fixtures';
import { HYPERV_DISCOVERY_SCRIPT_ORDER, HYPERV_SCRIPTS } from '../../src/adapters/hyperv.adapter';

// ---- Hyper-V adapter script matchers (scripts are module-private in hyperv.adapter.ts) -----
const PS = {
  health: /\$PSVersionTable\.PSVersion/,
  hostInfo: /\$cs = Get-CimInstance Win32_ComputerSystem/,
  switches: /^\s*Get-VMSwitch \|/,
  storage: /\$pools = @\(\)/,
  vms: /^\s*Get-VM \| ForEach-Object/,
  cluster: /\$cluster = Get-Cluster -ErrorAction SilentlyContinue\s*\n\s*if \(-not \$cluster\)/,
};

const CREDS = { username: 'svc-discovery', password: 'fake-only-password', domain: 'LAB' };

function scriptedHyperVHost(): FakeHyperVHost {
  return new FakeHyperVHost({ hostname: 'hv01.lab.test', addresses: ['10.0.0.11'] })
    .onJson(PS.health, '5.1.20348.2849')
    .onJson(PS.hostInfo, {
      Hostname: 'HV01', FQDN: 'hv01.lab.test', OsVersion: 'Microsoft Windows Server 2022 Datacenter', OsBuild: 20348,
      CpuModel: 'Intel Xeon Silver 4314', CpuSockets: 2, CpuCoresPerSocket: 16, CpuLogicalProcs: 64,
      TotalRamGb: 255.62, FreeRamGb: 101.3, HyperVVersion: '10.0.20348.1', NumaNodes: 2, ClusterName: '', ScvmmManaged: false,
    })
    .onJson(PS.switches, [{ Name: 'vSwitch-LAN', SwitchType: 'External', ConnectedAdapter: 'Intel X710', BandwidthMbps: 0 }])
    .onJson(PS.storage, { Name: 'Local-D:\\Hyper-V', TotalGb: 1862.9, FreeGb: 1200.1, Type: 'Local', Path: 'D:\\Hyper-V' })
    .onJson(PS.vms, [
      {
        VMName: 'web01', VMId: '6f1c1d2e-0000-4000-8000-000000000001', Generation: 'gen2', State: 'running',
        CpuCount: 4, MemoryAssignedGb: 8, MemoryDemandGb: 3.2, MemoryMinimumGb: 2, MemoryMaximumGb: 16, Uptime: 86400,
        IntegrationServicesVersion: '10.0.20348', CheckpointCount: 0, ReplicationState: 'disabled', ReplicationHealth: 'notapplicable',
        VirtualDisks: { ControllerType: 'SCSI', ControllerLocation: 0, Path: 'D:\\Hyper-V\\web01.vhdx', SizeGb: 40.5, Format: 'VHDX', Dynamic: true },
        NetworkAdapters: { Name: 'Network Adapter', SwitchName: 'vSwitch-LAN', MacAddress: '00155D010101', VlanId: 20, BandwidthMinimumMbps: 0, BandwidthMaximumMbps: 0 },
        IpAddresses: ['10.0.20.15'], GuestOsVersion: 'D:\\Hyper-V',
      },
    ])
    .onJson(PS.cluster, {});
}

describe('FakeHyperVHost — client level (WinRmClient.fromCredentials seam)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('drives HyperVAdapter.discover end to end on a read-only source host', async () => {
    // M1-02: discover() runs eight id-tagged scripts and returns HyperVDiscoveryResultV1
    // (synthetic fixture, see test/hyperv/fixtures).
    const host = fixtureHost(loadFixture('standalone-2022-local'));
    const handle = installFakeWinRmClients([host]);

    const result = await new HyperVAdapter().discover('10.0.0.11', CREDS);

    expect(result.schemaVersion).toBe(1);
    expect(result.host.hostname).toBe('hv01');
    expect(result.host.clusterName).toBeNull();
    expect(result.switches).toHaveLength(3);
    expect(result.vms).toHaveLength(6);
    expect(result.vms[1]).toMatchObject({ vmName: 'web01', firmware: expect.objectContaining({ generation: 2 }), cpuCount: 4 });
    expect(result.vms[1].disks[0]).toMatchObject({ format: 'VHDX', vhdType: 'Differencing', virtualSizeGb: 60 }); // the legacy bridge collapsed this to dynamic: true
    expect(result.rawOutputSha256).toMatch(/^[0-9a-f]{64}$/);

    // Command log: exactly the eight discovery scripts ran, in order, nothing else, all read-only.
    expect(host.executedCommands()).toHaveLength(8);
    HYPERV_DISCOVERY_SCRIPT_ORDER.forEach((k, i) => expect(host.executedCommands()[i]).toContain(`pwt-script-id: ${HYPERV_SCRIPTS[k].id}`));
    expect(host.unmatchedCommands()).toEqual([]);
    expect(() => host.assertOnlyReadOnlyCommands()).not.toThrow();
    expect(handle.clients).toHaveLength(1); // one WinRM client per discovery
    expect(handle.unknownAddresses).toEqual([]);
  });

  it('matches by script id marker, prefers later rules and honours `times`', async () => {
    const host = new FakeWinRmHost({ hostname: 'win01' })
      .on('inventory.os', { stdout: 'first' })
      .on('inventory.os', { stdout: 'once' }, 1);
    const client = host.client();
    const script = '# pwt-script-id: inventory.os\nGet-CimInstance Win32_OperatingSystem | ConvertTo-Json';
    expect((await client.executePowerShell(script)).stdout).toBe('once');
    expect((await client.executePowerShell(script)).stdout).toBe('first');
    expect((await client.executePowerShell('Get-Date')).exitCode).toBe(1); // unmatched
    expect(host.unmatchedCommands()).toEqual(['Get-Date']);
    expect(host.commandLog.map((e) => e.outcome)).toEqual(['ok', 'ok', 'unmatched']);
  });

  it('returns non-zero exit codes with stderr (adapter turns it into an error)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv02' }).on(PS.health, {
      exitCode: 1,
      stderr: "Get-VMHost : The term 'Get-VMHost' is not recognized",
    });
    installFakeWinRmClients([host]);
    const raw = await host.client().executePowerShell('$PSVersionTable.PSVersion.ToString() | ConvertTo-Json');
    expect(raw).toEqual({ stdout: '', stderr: expect.stringContaining('not recognized'), exitCode: 1 });

    const health = await new HyperVAdapter().health('hv02', CREDS);
    expect(health.reachable).toBe(false);
    // M1-01/M1-02: a missing Hyper-V cmdlet is typed 'hyperv-role-missing', not a generic failure.
    expect(health.error).toMatch(/Hyper-V is not available on hv02: .*not recognized/);
  });

  it.each([
    ['auth', DiscoveryAuthError, /WinRM authentication failed/],
    ['timeout', DiscoveryTimeoutError, /timed out after 30000ms/],
    ['connection-refused', DiscoveryConnectionError, /ECONNREFUSED hv03:5986/], // https/5986 is the default (ADR-006)
    ['http-error', DiscoveryConnectionError, /HTTP 500/],
  ] as const)('simulates %s with the real client message so the adapter types it correctly', async (kind, errType, msg) => {
    const host = new FakeHyperVHost({ hostname: 'hv03' }).onJson(PS.health, '5.1').failNext(kind);
    installFakeWinRmClients([host]);
    const adapter = new HyperVAdapter() as unknown as {
      execPowerShell(h: string, c: typeof CREDS, s: string): Promise<string>;
    };
    const err = await adapter.execPowerShell('hv03', CREDS, '$PSVersionTable.PSVersion').catch((e) => e);
    expect(err).toBeInstanceOf(errType);
    expect(err.message).toMatch(msg);
    // failNext(kind) is consumed: the next call succeeds.
    await expect(adapter.execPowerShell('hv03', CREDS, '$PSVersionTable.PSVersion')).resolves.toContain('5.1');
    expect(host.authAttempts).toBe(2);
    expect(host.commandLog[0]).toMatchObject({ outcome: 'failed', failure: kind, command: '<connect>' });
  });

  it('rejects wrong credentials as an auth failure', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv04', credentials: { username: 'svc-discovery', password: 'right' } }).onJson(PS.health, '5.1');
    installFakeWinRmClients([host]);
    const health = await new HyperVAdapter().health('hv04', { username: 'svc-discovery', password: 'wrong' });
    expect(health).toMatchObject({ reachable: false, error: expect.stringMatching(/authentication failed/) });
    expect((await new HyperVAdapter().health('hv04', { username: 'LAB\\svc-discovery', password: 'right' })).reachable).toBe(true);
  });

  it('answers ECONNREFUSED for an address no fake host serves', async () => {
    const handle = installFakeWinRmClients([scriptedHyperVHost()]);
    const health = await new HyperVAdapter().health('hv-unknown.lab.test', CREDS);
    expect(health).toMatchObject({ reachable: false, error: expect.stringMatching(/ECONNREFUSED hv-unknown\.lab\.test:5986/) }); // https default (ADR-006)
    expect(handle.unknownAddresses).toEqual(['hv-unknown.lab.test']);
  });

  describe('source-host read-only guard', () => {
    it.each([
      'Remove-VM -Name web01 -Force',
      'Stop-VM -Name web01 -TurnOff',
      'Restart-Computer -Force',
      'Stop-Computer -Force',
      'Set-VM -Name web01 -ProcessorCount 8',
      'New-VM -Name x -MemoryStartupBytes 1GB',
      'Move-VM -Name web01 -DestinationHost hv02 -IncludeStorage',
      'Export-VM -Name web01 -Path \\\\share\\exp',
      'Import-VM -Path C:\\x.vmcx',
      'Get-Disk 1 | Clear-Disk -RemoveData -Confirm:$false',
      'Format-Volume -DriveLetter D',
      'Get-VM web01 | Remove-VMSnapshot',
      'remove-item C:\\ProgramData\\x -recurse',
      'Get-ChildItem C:\\temp | ForEach-Object { rm $_.FullName }',
      '[System.IO.File]::Delete("C:\\boot.ini")',
      '(Get-VM web01).Stop()',
      'Invoke-Expression "Stop-VM web01"',
      'Get-VM | ConvertTo-Json > C:\\out.json',
    ])('blocks %s and fails the test unless acknowledged', async (script) => {
      const host = new FakeHyperVHost({ hostname: 'hv-src' }).on(/.*/, { stdout: 'should never be returned' });
      const err = await host.client().executePowerShell(script).catch((e) => e);
      expect(err).toBeInstanceOf(ReadOnlyViolationError);
      expect(err.message).toMatch(/Non read-only command sent to source host 'hv-src'/);
      expect(host.commandLog[0].outcome).toBe('blocked');
      expect(host.executedCommands()).toEqual([]);
      expect(host.takeViolations()).toHaveLength(1); // acknowledge, otherwise afterEach fails this test
    });

    it('cannot make a source host writable', () => {
      expect(() => new FakeHyperVHost({ hostname: 'x', role: 'source', readOnly: false })).toThrow(/cannot be made writable/);
    });

    it('a target host accepts write commands but records them', async () => {
      const target = new FakeHyperVHost({ hostname: 'hv-tgt', role: 'target' }).on(/^New-VM/, { stdout: 'created' });
      await expect(target.client().executePowerShell('New-VM -Name web01 -Generation 2')).resolves.toMatchObject({ stdout: 'created' });
      expect(target.ran(/^New-VM/)).toBe(true);
      expect(() => target.assertOnlyReadOnlyCommands()).toThrow(/New-VM/);
    });

    // M1-01: the real client sends `powershell.exe -EncodedCommand <b64>`; a caller may hand the
    // fake the full command line. The fake decodes it before the guard, rules and command log.
    const encodedLine = (script: string) => `powershell.exe ${encodePowerShellArguments(script)}`;

    it('decodes an -EncodedCommand command line before matching and logging (client level)', async () => {
      const host = new FakeHyperVHost({ hostname: 'hv-enc' }).onJson('hv.health', '5.1');
      const script = '# pwt-script-id: hv.health\n$PSVersionTable.PSVersion.ToString() | ConvertTo-Json';
      await expect(host.client().executePowerShell(encodedLine(script))).resolves.toMatchObject({ exitCode: 0, stdout: '"5.1"' });
      expect(host.executedCommands()).toEqual([script]);
      expect(host.commandLog[0]).toMatchObject({ outcome: 'ok', rule: 'id:hv.health' });
    });

    it.each([
      ['powershell.exe full command line', (s: string) => `powershell.exe ${encodePowerShellArguments(s)}`],
      ['bare WS-Man arguments', (s: string) => encodePowerShellArguments(s)],
      ['pwsh -enc short form', (s: string) => `pwsh -enc ${Buffer.from(s, 'utf16le').toString('base64')}`],
      ['executeCommand on a fake shell', null],
    ] as const)('blocks an encoded Remove-VM on a source host (%s)', async (_label, wrap) => {
      const host = new FakeHyperVHost({ hostname: 'hv-src-enc' }).on(/.*/, { stdout: 'should never be returned' });
      const script = 'Remove-VM -Name web01 -Force';
      const client = host.client();
      const err = wrap
        ? await client.executePowerShell(wrap(script)).catch((e) => e)
        : await client.executeCommand(await client.createShell(), encodedLine(script)).catch((e) => e);
      expect(err).toBeInstanceOf(ReadOnlyViolationError);
      expect(host.commandLog[0]).toMatchObject({ outcome: 'blocked', command: script });
      expect(host.executedCommands()).toEqual([]);
      expect(host.takeViolations()).toEqual([expect.objectContaining({ command: script, violations: ["destructive cmdlet 'Remove-VM'"] })]);
    });

    it('blocks a destructive command nested in an -EncodedCommand inside an otherwise read-only script', async () => {
      const inner = Buffer.from('Stop-VM -Name web01 -TurnOff', 'utf16le').toString('base64');
      const host = new FakeHyperVHost({ hostname: 'hv-src-nest' }).on(/.*/, { stdout: 'x' });
      const err = await host.client().executePowerShell(`Get-Date; powershell.exe -NoProfile -EncodedCommand ${inner}`).catch((e) => e);
      expect(err).toBeInstanceOf(ReadOnlyViolationError);
      expect(host.takeViolations()[0].violations).toEqual(["in -EncodedCommand: destructive cmdlet 'Stop-VM'"]);
    });

    it('treats an undecodable -EncodedCommand payload as a violation (fail closed)', async () => {
      const host = new FakeHyperVHost({ hostname: 'hv-src-bad' }).on(/.*/, { stdout: 'x' });
      const err = await host.client().executePowerShell('powershell.exe -EncodedCommand not*base64').catch((e) => e);
      expect(err).toBeInstanceOf(ReadOnlyViolationError);
      expect(host.takeViolations()[0].violations[0]).toMatch(/undecodable -EncodedCommand payload/);
    });
  });
});

describe('FakeHyperVHost — WS-Man transport level (real WinRmClient)', () => {
  afterEach(() => jest.restoreAllMocks());

  const realClient = (host: string, overrides: Partial<ConstructorParameters<typeof WinRmClient>[0]> = {}) =>
    new WinRmClient({ host, scheme: 'http', username: 'svc-discovery', password: 'fake-only-password', auth: 'basic', retries: 0, retryDelayMs: 0, ...overrides });

  it('runs a script through Create/Command/Receive/Delete and round-trips quoting', async () => {
    const script = `Get-Item "C:\\a&b<c>" | Select-Object Name, @{N='Q';E={'it''s'}} | ConvertTo-Json`;
    const host = new FakeHyperVHost({ hostname: 'hv10.lab.test', addresses: ['10.0.0.10'] }).on(
      (s) => s === script,
      { json: { Name: 'a&b<c>' } },
    );
    const transport = installFakeWsmanTransport([host]);

    const out = await realClient('10.0.0.10').executePowerShell(script);

    expect(out.exitCode).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({ Name: 'a&b<c>' });
    expect(host.executedCommands()).toEqual([script]);
    expect(transport.requests.map((r) => r.action.split('/').pop())).toEqual(['Create', 'Command', 'Receive', 'Delete']);
    // M1-01: the real client sent -EncodedCommand; the fake decoded it natively.
    expect(transport.requests[1].commandEncoding).toBe('encoded');
    expect(transport.requests.every((r) => r.authScheme === 'basic' && r.status === 200)).toBe(true);
  });

  it('delivers non-zero exit code and stderr', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv11' }).on(/Get-VMHost/, { exitCode: 1, stderr: 'Hyper-V role not installed' });
    installFakeWsmanTransport([host]);
    await expect(realClient('hv11').executePowerShell('Get-VMHost | ConvertTo-Json')).resolves.toEqual({
      stdout: '',
      stderr: 'Hyper-V role not installed',
      exitCode: 1,
    });
  });

  it.each([
    ['auth', /WinRM authentication failed \(Basic\)/],
    ['timeout', /WinRM request timed out after 5000ms/],
    ['connection-refused', /ECONNREFUSED hv12:5985/],
    ['http-error', /WinRM request failed: HTTP 500/],
  ] as const)('real client surfaces %s', async (kind, msg) => {
    const host = new FakeHyperVHost({ hostname: 'hv12' }).failAlways(kind);
    installFakeWsmanTransport([host]);
    await expect(realClient('hv12', { timeoutMs: 5000 }).executePowerShell('Get-Date')).rejects.toThrow(msg);
    expect(host.executedCommands()).toEqual([]);
  });

  it('counts authentication attempts (bad password, retries disabled → exactly one)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv13', credentials: { username: 'svc-discovery', password: 'right' } });
    installFakeWsmanTransport([host]);
    await expect(realClient('hv13', { password: 'wrong' }).executePowerShell('Get-Date')).rejects.toThrow(/authentication failed/);
    expect(host.authAttempts).toBe(1);
  });

  // Was an `it.failing` tripwire until M1-01 removed the retry on 401.
  it('M1-01: real WinRmClient with default retries makes exactly one auth attempt on a bad password', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv14', credentials: { username: 'svc-discovery', password: 'right' } });
    installFakeWsmanTransport([host]);
    await realClient('hv14', { password: 'wrong', retries: 2 }).executePowerShell('Get-Date').catch(() => undefined);
    expect(host.authAttempts).toBe(1);
  });

  it('NTLM: Type 1 negotiate → Type 2 challenge → Type 3 authenticate completes with the pure-TS MD4 (M1-01, F-1 fixed)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv15' }).onJson(/Get-Date/, '2026-11-12');
    const transport = installFakeWsmanTransport([host]);
    await expect(realClient('hv15', { auth: 'ntlm' }).executePowerShell('Get-Date | ConvertTo-Json')).resolves.toMatchObject({ exitCode: 0 });
    expect(transport.requests[0]).toMatchObject({ authScheme: 'ntlm-negotiate', status: 401 });
    expect(transport.requests[1]).toMatchObject({ authScheme: 'ntlm-authenticate', status: 200 });
  });

  it('blocks an -EncodedCommand Remove-VM from the real client on a source host and answers with a SOAP fault', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv16' }).on(/.*/, { stdout: 'should never be returned' });
    const transport = installFakeWsmanTransport([host]);
    await expect(realClient('hv16').executePowerShell('Remove-VM -Name web01 -Force')).rejects.toThrow(/HTTP 500/);
    const command = transport.requests.find((r) => r.action.endsWith('/Command'));
    expect(command).toMatchObject({ commandEncoding: 'encoded', status: 500 }); // it really was encoded on the wire
    expect(host.commandLog).toEqual([expect.objectContaining({ outcome: 'blocked', command: 'Remove-VM -Name web01 -Force' })]);
    expect(host.executedCommands()).toEqual([]);
    expect(host.takeViolations()).toEqual([
      expect.objectContaining({ transport: 'wsman', command: 'Remove-VM -Name web01 -Force', violations: ["destructive cmdlet 'Remove-VM'"] }),
    ]);
  });

  it('still accepts the legacy -Command "<script>" form', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv17' }).onJson(/Get-Date/, '2026-11-18');
    const transport = installFakeWsmanTransport([host]);
    // Rewrite the real client's -EncodedCommand into the -Command form before the fake parses it.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const httpMock = (require('http') as typeof import('http')).request as unknown as jest.Mock;
    const fake = httpMock.getMockImplementation()!;
    httpMock.mockImplementation((...a: unknown[]) => {
      const req = fake(...a) as { write: (c: string | Buffer) => boolean };
      const write = req.write.bind(req);
      req.write = (c) =>
        write(
          String(c).replace(
            /-EncodedCommand ([A-Za-z0-9+/=]+)/,
            (_m, b64: string) => `-Command "${Buffer.from(b64, 'base64').toString('utf16le').replace(/"/g, '&quot;')}"`,
          ),
        );
      return req;
    });
    await expect(realClient('hv17').executePowerShell('Get-Date | ConvertTo-Json')).resolves.toMatchObject({ stdout: '"2026-11-18"' });
    expect(host.executedCommands()).toEqual(['Get-Date | ConvertTo-Json']);
    expect(transport.requests.find((r) => r.action.endsWith('/Command'))?.commandEncoding).toBe('command');
  });

  it('parses -EncodedCommand / -Command arguments and faults on an undecodable payload', () => {
    expect(parseWsmanCommandScript(`<rsp:Arguments>${encodePowerShellArguments('Get-VM')}</rsp:Arguments>`)).toEqual({
      script: 'Get-VM',
      encoding: 'encoded',
    });
    expect(parseWsmanCommandScript('<rsp:Arguments>-NoProfile -Command "Get-VM &amp;&amp; x"</rsp:Arguments>')).toEqual({
      script: 'Get-VM && x',
      encoding: 'command',
    });
    expect(parseWsmanCommandScript('<rsp:Arguments>-NoProfile -EncodedCommand QQ=</rsp:Arguments>')).toEqual({
      error: 'FakeWsman: -EncodedCommand payload is not valid base64 UTF-16LE',
    });
  });

  it('refuses unknown non-loopback hosts without touching the network', async () => {
    const transport = installFakeWsmanTransport([]);
    await expect(realClient('10.255.255.1').executePowerShell('Get-Date')).rejects.toThrow(/ECONNREFUSED 10\.255\.255\.1/);
    expect(transport.requests[0]).toMatchObject({ host: '10.255.255.1', status: 'error' });
  });
});
