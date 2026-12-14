/**
 * M1-01: the REAL WinRmClient against the WS-Man fake transport (no network; ADR-009 §5).
 * Covers defaults (https/5986, cert verification), the full NTLM negotiate + command round trip,
 * exactly one auth attempt, transient-only retries, typed errors and secret-free messages.
 */
import { EventEmitter } from 'events';
import { createHmac } from 'crypto';
import { WinRmClient, powerShellCommandLineLength, WINRM_MAX_COMMAND_LINE } from '../../src/winrm/winrm-client';
import { ntowfV2 } from '../../src/winrm/ntlm';
import {
  DiscoveryAuthError,
  DiscoveryConnectionError,
  DiscoveryTimeoutError,
  discoveryErrorTypeOf,
} from '../../src/errors';
import { FakeHyperVHost, installFakeWsmanTransport } from '../fakes';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const httpsModule = require('https') as typeof import('https');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const httpModule = require('http') as typeof import('http');

const PASSWORD = 'fake-only-Pa55word!';

function client(host: string, overrides: Partial<ConstructorParameters<typeof WinRmClient>[0]> = {}): WinRmClient {
  return new WinRmClient({ host, username: 'svc-discovery', password: PASSWORD, domain: 'LAB', retryDelayMs: 0, ...overrides });
}

afterEach(() => jest.restoreAllMocks());

describe('WinRmClient defaults (ADR-006)', () => {
  it('defaults to HTTPS on 5986 with certificate verification on and NTLM', () => {
    expect(client('h').connection).toEqual({ host: 'h', scheme: 'https', port: 5986, verifyCert: true, auth: 'ntlm' });
  });

  it('uses http/5985 only when requested explicitly', () => {
    expect(client('h', { scheme: 'http' }).connection).toMatchObject({ scheme: 'http', port: 5985, verifyCert: false });
    expect(WinRmClient.fromCredentials({ hostAddress: 'h', username: 'u', password: 'p' }).connection).toMatchObject({ scheme: 'https', port: 5986, verifyCert: true });
    expect(WinRmClient.fromCredentials({ hostAddress: 'h', username: 'u', password: 'p', useHttps: false }).connection).toMatchObject({ scheme: 'http', port: 5985 });
    expect(WinRmClient.fromCredentials({ hostAddress: 'h', username: 'u', password: 'p', scheme: 'http', port: 15985 }).connection).toMatchObject({ scheme: 'http', port: 15985 });
  });

  it('passes rejectUnauthorized=true and a keep-alive agent to https.request', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv20' }).onJson(/Get-Date/, 'x');
    installFakeWsmanTransport([host]);
    await client('hv20').executePowerShell('Get-Date | ConvertTo-Json');
    const calls = (httpsModule.request as unknown as jest.Mock).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const [opts] of calls) {
      expect(opts).toMatchObject({ hostname: 'hv20', port: 5986, rejectUnauthorized: true });
      expect(opts.agent).toBeInstanceOf(httpsModule.Agent);
    }
    expect((httpModule.request as unknown as jest.Mock).mock.calls).toHaveLength(0);
  });
});

describe('WinRmClient over the WS-Man fake (real client, fake transport)', () => {
  it('completes NTLM negotiate → challenge → authenticate for Create/Command/Receive/Delete and runs the script', async () => {
    const script = `# pwt-script-id: test.roundtrip\nGet-Item "C:\\a&b<c>" | Select-Object Name, @{N='Q';E={'it''s 100%'}} | ConvertTo-Json -Compress`;
    const host = new FakeHyperVHost({ hostname: 'hv21.lab.test', addresses: ['10.0.0.21'], credentials: { username: 'svc-discovery' } })
      .on('test.roundtrip', { stdout: '{"Name":"a&b<c>","Q":"it\'s 100%"}' });
    const transport = installFakeWsmanTransport([host]);

    const out = await client('10.0.0.21').executePowerShell(script);

    expect(out).toEqual({ stdout: '{"Name":"a&b<c>","Q":"it\'s 100%"}', stderr: '', exitCode: 0 });
    expect(host.executedCommands()).toEqual([script]); // exact text reached the (read-only) host
    expect(transport.requests.filter((r) => r.action.endsWith('/Command') && r.status === 200).map((r) => r.commandEncoding)).toEqual(['encoded']); // travelled as -EncodedCommand
    const ops = transport.requests.map((r) => `${r.action.split('/').pop()}:${r.authScheme}:${r.status}`);
    expect(ops).toEqual([
      'Create:ntlm-negotiate:401', 'Create:ntlm-authenticate:200',
      'Command:ntlm-negotiate:401', 'Command:ntlm-authenticate:200',
      'Receive:ntlm-negotiate:401', 'Receive:ntlm-authenticate:200',
      'Delete:ntlm-negotiate:401', 'Delete:ntlm-authenticate:200',
    ]);
    expect(transport.requests.every((r) => r.scheme === 'https' && r.port === 5986)).toBe(true);
    expect(host.authAttempts).toBe(4);
  });

  it('sends an NTLMv2 Type 3 that a server can verify with the password (NTProofStr over the fake challenge)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv22' }).onJson(/Get-Date/, 'x');
    installFakeWsmanTransport([host]);
    await client('hv22').executePowerShell('Get-Date | ConvertTo-Json');

    const authHeaders = (httpsModule.request as unknown as jest.Mock).mock.calls.map(([opts]) => String(opts.headers.Authorization));
    // Windows WinRM only offers 'Negotiate'; raw NTLMSSP tokens travel inside it (lab finding 2026-12-14).
    expect(authHeaders.every((h) => h.startsWith('Negotiate '))).toBe(true);
    const type3 = authHeaders
      .map((h) => Buffer.from(h.replace(/^Negotiate /, ''), 'base64'))
      .filter((b) => b.readUInt32LE(8) === 3);
    expect(type3.length).toBe(4);
    const field = (m: Buffer, off: number) => m.subarray(m.readUInt32LE(off + 4), m.readUInt32LE(off + 4) + m.readUInt16LE(off));
    for (const msg of type3) {
      const user = field(msg, 36).toString('utf16le');
      const domain = field(msg, 28).toString('utf16le');
      expect({ user, domain }).toEqual({ user: 'svc-discovery', domain: 'LAB' });
      const nt = field(msg, 20);
      const serverChallenge = Buffer.from('0123456789abcdef', 'hex'); // what the fake's Type 2 sends
      const proof = createHmac('md5', ntowfV2(PASSWORD, user, domain)).update(Buffer.concat([serverChallenge, nt.subarray(16)])).digest();
      expect(nt.subarray(0, 16)).toEqual(proof);
      // The password itself never appears in the message.
      expect(msg.includes(Buffer.from(PASSWORD, 'utf16le'))).toBe(false);
    }
  });

  it('bad password → exactly ONE authentication attempt and errorType auth, even with retries=2 (Basic, fake verifies the password)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv23', credentials: { username: 'svc-discovery', password: 'right' } });
    installFakeWsmanTransport([host]);
    const err = await client('hv23', { auth: 'basic', retries: 2, domain: '' }).executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(discoveryErrorTypeOf(err)).toBe('auth');
    expect(err.message).toBe('WinRM authentication failed (Basic)');
    expect(err.message).not.toContain(PASSWORD);
    expect(host.authAttempts).toBe(1);
    expect(host.executedCommands()).toEqual([]);
  });

  it('rejected NTLM account → exactly one Type 3 attempt and errorType auth', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv24', credentials: { username: 'someone-else' } });
    const transport = installFakeWsmanTransport([host]);
    const err = await client('hv24', { retries: 2 }).executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(err.message).toBe('WinRM authentication failed (NTLM)');
    expect(host.authAttempts).toBe(1);
    expect(transport.requests.filter((r) => r.authScheme === 'ntlm-authenticate')).toHaveLength(1);
  });

  it('retries a transient connection error (ECONNREFUSED) at most twice, then succeeds', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv25' }).onJson(/Get-Date/, 'ok').failNext('connection-refused', 2);
    const transport = installFakeWsmanTransport([host]);
    await expect(client('hv25', { retries: 2 }).executePowerShell('Get-Date | ConvertTo-Json')).resolves.toMatchObject({ exitCode: 0 });
    expect(transport.requests.filter((r) => r.status === 'error')).toHaveLength(2);
  });

  it('gives up after 2 retries (3 attempts) with errorType connection; retries option is capped at 2', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv26' }).failAlways('connection-refused');
    const transport = installFakeWsmanTransport([host]);
    const err = await client('hv26', { retries: 10 }).executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(discoveryErrorTypeOf(err)).toBe('connection');
    expect(err.message).toMatch(/ECONNREFUSED hv26:5986/);
    expect(transport.requests).toHaveLength(3);
  });

  it('a timeout is typed timeout and not retried', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv27' }).failAlways('timeout');
    const transport = installFakeWsmanTransport([host]);
    const err = await client('hv27', { retries: 2, timeoutMs: 5000 }).executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryTimeoutError);
    expect(discoveryErrorTypeOf(err)).toBe('timeout');
    expect(err.message).toBe('WinRM request timed out after 5000ms');
    expect(transport.requests).toHaveLength(1);
  });

  it('an HTTP 500 SOAP fault is typed connection, includes the fault reason and is not retried', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv28' }).failAlways('http-error');
    const transport = installFakeWsmanTransport([host]);
    const err = await client('hv28').executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toBe('WinRM request failed: HTTP 500: Simulated WS-Man internal error');
    expect(transport.requests.filter((r) => r.status === 500)).toHaveLength(1);
  });

  it('returns a non-zero PowerShell exit code with stderr (typed remote-script by the adapter)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv29' }).on(/Get-VMHost/, { exitCode: 1, stderr: 'boom' });
    installFakeWsmanTransport([host]);
    await expect(client('hv29').executePowerShell('Get-VMHost | ConvertTo-Json')).resolves.toEqual({ stdout: '', stderr: 'boom', exitCode: 1 });
  });

  it('a destructive script never runs on a source host: the fake refuses it (guard sees the decoded text)', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv30' });
    installFakeWsmanTransport([host]);
    await expect(client('hv30').executePowerShell('Stop-VM -Name web01 -TurnOff')).rejects.toThrow(/HTTP 500/);
    expect(host.takeViolations()).toEqual([expect.objectContaining({ violations: ["destructive cmdlet 'Stop-VM'"] })]);
  });

  it('rejects a script longer than the cmd.exe command line before sending anything', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv31' });
    const transport = installFakeWsmanTransport([host]);
    const long = `# ${'x'.repeat(4000)}\nGet-Date`;
    expect(powerShellCommandLineLength(long)).toBeGreaterThan(WINRM_MAX_COMMAND_LINE);
    await expect(client('hv31').executePowerShell(long)).rejects.toThrow(RangeError);
    expect(transport.requests.map((r) => r.action.split('/').pop())).not.toContain('Command');
  });
});

describe('WinRmClient TLS failures (stubbed https.request)', () => {
  it('a certificate verification error is typed connection, explains itself and is not retried', async () => {
    const spy = jest.spyOn(httpsModule, 'request').mockImplementation((() => {
      const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
      req.setTimeout = () => req;
      req.write = () => true;
      req.end = () => {
        const e = new Error('self-signed certificate') as NodeJS.ErrnoException;
        e.code = 'DEPTH_ZERO_SELF_SIGNED_CERT';
        setImmediate(() => req.emit('error', e));
        return req;
      };
      req.destroy = () => req;
      return req;
    }) as unknown as typeof httpsModule.request);
    const err = await client('hv32', { retries: 2 }).executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(err.message).toMatch(/TLS certificate verification failed for hv32:5986 \(DEPTH_ZERO_SELF_SIGNED_CERT\)/);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('WinRmClient: shell access denied after a successful logon (lab finding 2026-12-14)', () => {
  it('types WSManFault Code 5 as auth with an actionable message, after exactly one auth attempt', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv-rmu' });
    host.shellAccessDenied = true;
    installFakeWsmanTransport([host]);
    const err = await client('hv-rmu').executePowerShell('Get-Date').catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryAuthError);
    expect(discoveryErrorTypeOf(err)).toBe('auth');
    expect(err.message).toMatch(/may not open a remote shell/);
    expect(err.message).not.toContain(PASSWORD);
    expect(host.authAttempts).toBe(1);
  });
});
