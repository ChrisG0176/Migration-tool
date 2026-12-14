/**
 * FakeWinRmHost / FakeHyperVHost — a scripted Windows host at the WinRM transport boundary.
 *
 * Two ways to put a fake in front of production code, neither of which edits `src/`:
 *
 * 1. Client level — `installFakeWinRmClients(hosts)` spies on `WinRmClient.fromCredentials`
 *    (the factory `HyperVAdapter.makeClient` uses) and returns a `FakeWinRmClient` bound to the
 *    host whose address matches. Use this for adapter/service tests.
 *
 * 2. WS-Man level — `installFakeWsmanTransport(hosts)` intercepts `http.request` /
 *    `https.request` for the fake hosts' addresses and speaks enough WS-Man (Create / Command /
 *    Receive / Delete, Basic and NTLM negotiate) that the REAL `WinRmClient` runs unmodified.
 *    Use this to test the client itself (retries on 401, typed errors, timeouts: M1-01).
 *
 * Scripts may arrive as `powershell.exe -EncodedCommand <base64 UTF-16LE>` (what the real
 * WinRmClient sends since M1-01) or as `-Command "<script>"`. Both levels decode the encoded form
 * BEFORE matching rules, logging the command and running the read-only guard, so rules, the
 * command log and `takeViolations()` always see the real script text. The classifier also decodes
 * any `-EncodedCommand` embedded inside a script, so encoding cannot hide a destructive command.
 *
 * Unknown non-loopback addresses fail with ECONNREFUSED; nothing is ever sent to a real host.
 */
import { EventEmitter } from 'events';
import { WinRmClient, WinRmConnectOptions } from '../../src/winrm/winrm-client';
import { classifyPowerShell, CommandClassification, decodeEncodedCommand, decodePowerShellCommandLine } from './command-guard';
import {
  ExecuteResult,
  FakeFailureKind,
  FakeHostBase,
  FakeHostOptions,
  FakeTransportError,
  ReadOnlyViolationError,
} from './fake-host-base';

// Plain require so jest.spyOn patches the real module objects (see test/setup/no-real-hosts.ts).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const httpModule = require('http') as typeof import('http');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const httpsModule = require('https') as typeof import('https');

export class FakeWinRmHost extends FakeHostBase {
  protected readonly transportName: string = 'winrm';

  /**
   * When true, the account authenticates but may not open a remote shell: Shell Create answers like
   * a Windows host whose WinRM RootSDDL does not grant the account (HTTP 500, WSManFault Code 5).
   * This is the default for a non-administrator local account (lab finding 2026-12-14).
   */
  shellAccessDenied = false;

  constructor(options: FakeHostOptions) {
    super(options);
  }

  protected classify(command: string, extraReadOnly: string[]): CommandClassification {
    return classifyPowerShell(command, extraReadOnly);
  }

  /**
   * Accepts a plain script or a full `powershell.exe ... -EncodedCommand <b64>` command line and
   * runs the decoded script (rules, command log and read-only guard all see the decoded text).
   */
  execute(command: string, transport?: string): ExecuteResult {
    return super.execute(decodePowerShellCommandLine(command) ?? command, transport);
  }

  /** Errors with the same messages the real WinRmClient produces, so adapters classify them the same way. */
  failureError(kind: FakeFailureKind, ctx: { port?: number; timeoutMs?: number } = {}): FakeTransportError {
    switch (kind) {
      case 'auth':
        return new FakeTransportError('WinRM authentication failed (NTLM)', 'auth', 'HTTP_401');
      case 'timeout':
      case 'hang':
        return new FakeTransportError(`WinRM request timed out after ${ctx.timeoutMs ?? 30000}ms`, kind, 'ETIMEDOUT');
      case 'connection-refused':
        return new FakeTransportError(`connect ECONNREFUSED ${this.hostname}:${ctx.port ?? 5985}`, kind, 'ECONNREFUSED');
      case 'http-error':
        return new FakeTransportError('WinRM request failed: HTTP 500', kind, 'HTTP_500');
    }
  }

  /** A client bound to this host (what `installFakeWinRmClients` hands to production code). */
  client(opts: Partial<FakeWinRmClientOptions> = {}): FakeWinRmClient {
    return new FakeWinRmClient(this, { port: 5985, timeoutMs: 30000, ...opts });
  }
}

/** A Hyper-V host. Same behaviour as FakeWinRmHost; the name matches ADR-009 §5. */
export class FakeHyperVHost extends FakeWinRmHost {}

// =============================================================================================
// 1. Client-level fake
// =============================================================================================

export interface FakeWinRmClientOptions {
  username?: string;
  password?: string;
  domain?: string;
  port: number;
  timeoutMs: number;
}

type WinRmPublic = Pick<WinRmClient, 'executePowerShell' | 'createShell' | 'executeCommand' | 'receiveOutput' | 'deleteShell'>;

/** Implements the public surface of WinRmClient against a FakeWinRmHost. */
export class FakeWinRmClient implements WinRmPublic {
  private shellSeq = 0;
  private readonly pending = new Map<string, ExecuteResult>();

  constructor(
    readonly host: FakeWinRmHost,
    readonly options: FakeWinRmClientOptions,
  ) {}

  private connect(): void {
    this.host.transportRequests += 1;
    this.host.authAttempts += 1;
    const failure = this.host.takeTransportFailure();
    if (failure) {
      this.host.recordTransportFailure(failure, 'winrm-client');
      throw this.host.failureError(failure, this.options);
    }
    if (!this.host.credentialsAccepted(this.options.username, { password: this.options.password })) {
      this.host.recordTransportFailure('auth', 'winrm-client');
      throw this.host.failureError('auth', this.options);
    }
  }

  async executePowerShell(script: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    this.connect();
    return this.host.execute(script, 'winrm-client');
  }

  async createShell(): Promise<string> {
    this.connect();
    return `FAKE-SHELL-${++this.shellSeq}`;
  }

  async executeCommand(shellId: string, command: string): Promise<string> {
    const commandId = `${shellId}-CMD-${this.pending.size + 1}`;
    this.pending.set(commandId, this.host.execute(command, 'winrm-client'));
    return commandId;
  }

  async receiveOutput(_shellId: string, commandId: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const r = this.pending.get(commandId);
    if (!r) throw new Error(`FakeWinRmClient: unknown CommandId ${commandId}`);
    this.pending.delete(commandId);
    return r;
  }

  async deleteShell(): Promise<void> {
    /* nothing to clean up */
  }
}

export interface FakeWinRmClientsHandle {
  /** Every client handed out, in order. */
  readonly clients: FakeWinRmClient[];
  /** Addresses that production code tried to reach that no fake answers on (they get ECONNREFUSED). */
  readonly unknownAddresses: string[];
  restore(): void;
}

/**
 * A WinRM client factory bound to fake hosts, with the same signature as `WinRmClient.fromCredentials`
 * (and the adapters' injectable `WinRmClientFactory`). Unknown addresses get a client whose every
 * call fails with ECONNREFUSED.
 */
export function fakeWinRmClientFactory(hosts: FakeWinRmHost[]): {
  factory: (opts: WinRmConnectOptions) => FakeWinRmClient;
  clients: FakeWinRmClient[];
  unknownAddresses: string[];
} {
  const clients: FakeWinRmClient[] = [];
  const unknownAddresses: string[] = [];
  const unreachable = new Map<string, FakeWinRmHost>();
  const factory = (opts: WinRmConnectOptions): FakeWinRmClient => {
    let host = hosts.find((h) => h.answersOn(opts.hostAddress));
    if (!host) {
      unknownAddresses.push(opts.hostAddress);
      host = unreachable.get(opts.hostAddress);
      if (!host) {
        host = new FakeWinRmHost({ hostname: opts.hostAddress }).failAlways('connection-refused');
        unreachable.set(opts.hostAddress, host);
      }
    }
    const client = new FakeWinRmClient(host, {
      username: opts.domain ? `${opts.domain}\\${opts.username}` : opts.username,
      password: opts.password,
      domain: opts.domain,
      port: opts.port ?? (opts.useHttps ? 5986 : 5985),
      timeoutMs: (opts.timeoutSeconds ?? 30) * 1000,
    });
    clients.push(client);
    return client;
  };
  return { factory, clients, unknownAddresses };
}

/**
 * Routes `WinRmClient.fromCredentials` to fake hosts. Restored by `handle.restore()` or
 * `jest.restoreAllMocks()`.
 */
export function installFakeWinRmClients(hosts: FakeWinRmHost[]): FakeWinRmClientsHandle {
  const { factory, clients, unknownAddresses } = fakeWinRmClientFactory(hosts);
  const spy = jest.spyOn(WinRmClient, 'fromCredentials').mockImplementation((opts) => factory(opts) as unknown as WinRmClient);
  return { clients, unknownAddresses, restore: () => spy.mockRestore() };
}

// =============================================================================================
// 2. WS-Man transport fake (real WinRmClient, fake http/https)
// =============================================================================================

export interface WsmanRequestRecord {
  host: string;
  scheme: 'http' | 'https';
  port?: number;
  action: string;
  authScheme: 'basic' | 'ntlm-negotiate' | 'ntlm-authenticate' | 'none';
  status: number | 'error' | 'timeout';
  /** Command requests only: how powershell.exe received the script on the wire. */
  commandEncoding?: 'encoded' | 'command';
}

export interface FakeWsmanTransportHandle {
  readonly requests: WsmanRequestRecord[];
  restore(): void;
}

const ACTION_CREATE = 'http://schemas.xmlsoap.org/ws/2004/09/transfer/Create';
const ACTION_DELETE = 'http://schemas.xmlsoap.org/ws/2004/09/transfer/Delete';
const ACTION_COMMAND = 'http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Command';
const ACTION_RECEIVE = 'http://schemas.microsoft.com/wbem/wsman/1/windows/shell/Receive';
const STATE_DONE = 'http://schemas.microsoft.com/wbem/wsman/1/windows/shell/CommandState/Done';

function envelope(body: string): string {
  return (
    '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" ' +
    'xmlns:rsp="http://schemas.microsoft.com/wbem/wsman/1/windows/shell"><s:Header/><s:Body>' +
    body +
    '</s:Body></s:Envelope>'
  );
}

function soapFault(reason: string): string {
  const safe = reason.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return envelope(`<s:Fault><s:Reason><s:Text xml:lang="en-US">${safe}</s:Text></s:Reason></s:Fault>`);
}

function unescapeXml(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
}

/**
 * Extracts the script from a WS-Man Command body: `-EncodedCommand <base64 UTF-16LE>` (M1-01) or
 * the legacy `-Command "<xml-escaped script>"`. Returns an error string when neither parses.
 */
export function parseWsmanCommandScript(body: string): { script: string; encoding: 'encoded' | 'command' } | { error: string } {
  const argsXml = /<rsp:Arguments>([\s\S]*?)<\/rsp:Arguments>/.exec(body)?.[1];
  if (argsXml === undefined) return { error: 'FakeWsman: Command request has no <rsp:Arguments>' };
  const args = unescapeXml(argsXml);
  const decoded = decodePowerShellCommandLine(args);
  if (decoded !== undefined) return { script: decoded, encoding: 'encoded' };
  const plain = /-Command "([\s\S]*)"\s*$/.exec(args)?.[1];
  if (plain !== undefined) return { script: plain, encoding: 'command' };
  const enc = /[-/]e\w*\s+(\S+)\s*$/i.exec(args)?.[1];
  if (enc !== undefined && decodeEncodedCommand(enc) === undefined) {
    return { error: 'FakeWsman: -EncodedCommand payload is not valid base64 UTF-16LE' };
  }
  return { error: 'FakeWsman: could not parse -EncodedCommand or -Command argument' };
}

/** A minimal NTLM Type 2 (challenge) message that `parseType2Message` accepts. */
function ntlmType2(): string {
  const buf = Buffer.alloc(48, 0);
  Buffer.from('4e544c4d53535000', 'hex').copy(buf, 0);
  buf.writeUInt32LE(2, 8);
  buf.writeUInt32LE(0x60088215, 20);
  Buffer.from('0123456789abcdef', 'hex').copy(buf, 24);
  // Real Windows WinRM answers in the scheme it offers: 'Negotiate <raw NTLMSSP>'.
  return 'Negotiate ' + buf.toString('base64');
}

function ntlmMessage(header: string): { type: number; username?: string } {
  const buf = Buffer.from(header.replace(/^(NTLM|Negotiate)\s+/i, ''), 'base64');
  if (buf.length < 12) return { type: 0 };
  const type = buf.readUInt32LE(8);
  if (type !== 3 || buf.length < 44) return { type };
  const len = buf.readUInt16LE(36);
  const off = buf.readUInt32LE(40);
  return { type, username: buf.subarray(off, off + len).toString('utf16le') };
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === name) return Array.isArray(v) ? String(v[0]) : String(v);
  }
  return undefined;
}

interface TransportState {
  hosts: FakeWinRmHost[];
  requests: WsmanRequestRecord[];
  results: Map<string, ExecuteResult>;
  seq: number;
}

class FakeWsmanResponse extends EventEmitter {
  constructor(
    readonly statusCode: number,
    readonly headers: Record<string, string>,
  ) {
    super();
  }
  setEncoding(): this {
    return this;
  }
}

/** Stands in for http.ClientRequest for one WS-Man POST. */
class FakeWsmanRequest extends EventEmitter {
  private readonly chunks: Buffer[] = [];
  private timeoutCb?: () => void;
  private timeoutMs?: number;
  private commandEncoding?: WsmanRequestRecord['commandEncoding'];
  destroyed = false;

  constructor(
    private readonly state: TransportState,
    private readonly host: FakeWinRmHost,
    private readonly opts: { headers?: unknown; port?: number | string },
    private readonly scheme: 'http' | 'https',
    private readonly onResponse?: (res: FakeWsmanResponse) => void,
  ) {
    super();
  }

  setTimeout(ms: number, cb?: () => void): this {
    this.timeoutMs = ms;
    this.timeoutCb = cb;
    return this;
  }

  setHeader(): this {
    return this;
  }

  write(chunk: string | Buffer): boolean {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return true;
  }

  end(chunk?: string | Buffer): this {
    if (chunk) this.write(chunk);
    setImmediate(() => this.process());
    return this;
  }

  destroy(err?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    if (err) setImmediate(() => this.emit('error', err));
    return this;
  }

  abort(): void {
    this.destroy();
  }

  private record(action: string, authScheme: WsmanRequestRecord['authScheme'], status: WsmanRequestRecord['status']): void {
    this.state.requests.push({
      host: this.host.hostname,
      scheme: this.scheme,
      port: this.opts.port !== undefined ? Number(this.opts.port) : undefined,
      action,
      authScheme,
      status,
      ...(this.commandEncoding ? { commandEncoding: this.commandEncoding } : {}),
    });
  }

  private respond(status: number, body: string, headers: Record<string, string> = {}): void {
    if (this.destroyed) return;
    const res = new FakeWsmanResponse(status, { 'content-type': 'application/soap+xml;charset=UTF-8', ...headers });
    this.onResponse?.(res);
    this.emit('response', res);
    setImmediate(() => {
      if (body) res.emit('data', Buffer.from(body, 'utf-8'));
      res.emit('end');
    });
  }

  private fail(kind: FakeFailureKind, action: string, authScheme: WsmanRequestRecord['authScheme']): void {
    const port = this.opts.port !== undefined ? Number(this.opts.port) : undefined;
    switch (kind) {
      case 'timeout':
      case 'hang':
        this.record(action, authScheme, 'timeout');
        if (this.timeoutCb) setImmediate(this.timeoutCb);
        else this.destroy(this.host.failureError(kind, { port, timeoutMs: this.timeoutMs }));
        return;
      case 'connection-refused': {
        this.record(action, authScheme, 'error');
        const err = new Error(`connect ECONNREFUSED ${this.host.hostname}:${port ?? 5985}`) as NodeJS.ErrnoException;
        err.code = 'ECONNREFUSED';
        this.destroy(err);
        return;
      }
      case 'http-error':
        this.record(action, authScheme, 500);
        this.respond(500, soapFault('Simulated WS-Man internal error'));
        return;
      case 'auth':
        this.record(action, authScheme, 401);
        this.respond(401, '', { 'www-authenticate': 'Negotiate' });
        return;
    }
  }

  private process(): void {
    if (this.destroyed) return;
    const body = Buffer.concat(this.chunks).toString('utf-8');
    // WS-Addressing Action (a:Action). A real Windows WinRM rejects an unknown mustUnderstand header
    // such as w:Action with HTTP 500 (lab finding 2026-12-14); the fake used to accept it.
    const action = /<a:Action[^>]*>([^<]+)<\/a:Action>/.exec(body)?.[1] ?? 'unknown';
    if (action === 'unknown' && /<w:Action[^>]*s:mustUnderstand="true"/.test(body)) {
      this.host.transportRequests += 1;
      return this.respond(500, soapFault('The WS-Management service cannot process a SOAP header in the request that is marked as mustUnderstand by the client.'));
    }
    const authz = headerValue(this.opts.headers, 'authorization') ?? '';
    const host = this.host;
    host.transportRequests += 1;

    // --- authentication -------------------------------------------------------------------
    let authScheme: WsmanRequestRecord['authScheme'] = 'none';
    let username: string | undefined;
    let password: string | undefined;
    if (/^Basic /i.test(authz)) {
      authScheme = 'basic';
      const decoded = Buffer.from(authz.slice(6), 'base64').toString('utf-8');
      const idx = decoded.indexOf(':');
      username = decoded.slice(0, idx);
      password = decoded.slice(idx + 1);
    } else if (/^NTLM /i.test(authz)) {
      // Like a default Windows WinRM service (Negotiate=true): the bare NTLM scheme is not offered,
      // so the request gets a 401 with 'WWW-Authenticate: Negotiate' and no challenge. This is the
      // real-host behaviour the first local lab run (2026-12-14) found; the fake used to accept it.
      authScheme = 'ntlm-negotiate';
      this.record(action, authScheme, 401);
      return this.respond(401, '', { 'www-authenticate': 'Negotiate' });
    } else if (/^Negotiate /i.test(authz)) {
      const msg = ntlmMessage(authz);
      if (msg.type === 1) {
        authScheme = 'ntlm-negotiate';
        // Connection-level failures happen on the first request; auth failures wait for Type 3.
        const pending = host.peekTransportFailure();
        if (pending && pending !== 'auth') {
          host.takeTransportFailure();
          host.recordTransportFailure(pending, 'wsman');
          return this.fail(pending, action, authScheme);
        }
        this.record(action, authScheme, 401);
        return this.respond(401, '', { 'www-authenticate': ntlmType2() });
      }
      authScheme = 'ntlm-authenticate';
      username = msg.username;
    }

    host.authAttempts += 1; // NTLM Type 1 returned above, so this is a real authentication attempt
    const failure = host.takeTransportFailure();
    if (failure) {
      host.recordTransportFailure(failure, 'wsman');
      return this.fail(failure, action, authScheme);
    }
    const accepted =
      authScheme === 'none'
        ? false
        : host.credentialsAccepted(username, authScheme === 'basic' ? { password } : 'username-only');
    if (!accepted) {
      host.recordTransportFailure('auth', 'wsman');
      return this.fail('auth', action, authScheme);
    }

    // --- WS-Man operations ----------------------------------------------------------------
    if (action === ACTION_CREATE) {
      if (host.shellAccessDenied) {
        this.record(action, authScheme, 500);
        return this.respond(
          500,
          envelope(
            '<s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="en-US">Access is denied. </s:Text></s:Reason>' +
              '<s:Detail><f:WSManFault xmlns:f="http://schemas.microsoft.com/wbem/wsman/1/wsmanfault" Code="5" Machine="fake">' +
              '<f:Message>Access is denied. </f:Message></f:WSManFault></s:Detail></s:Fault>',
          ),
        );
      }
      const shellId = `FAKE-SHELL-${++this.state.seq}`;
      this.record(action, authScheme, 200);
      return this.respond(200, envelope(`<rsp:Shell><rsp:ShellId>${shellId}</rsp:ShellId></rsp:Shell>`));
    }

    if (action === ACTION_COMMAND) {
      const parsed = parseWsmanCommandScript(body);
      if ('error' in parsed) {
        this.record(action, authScheme, 500);
        return this.respond(500, soapFault(parsed.error));
      }
      const { script } = parsed;
      this.commandEncoding = parsed.encoding;
      let result: ExecuteResult;
      try {
        result = host.execute(script, 'wsman');
      } catch (e) {
        if (e instanceof FakeTransportError) return this.fail(e.kind, action, authScheme);
        if (e instanceof ReadOnlyViolationError) {
          this.record(action, authScheme, 500);
          return this.respond(500, soapFault(e.message));
        }
        throw e;
      }
      const commandId = `FAKE-CMD-${++this.state.seq}`;
      this.state.results.set(commandId, result);
      this.record(action, authScheme, 200);
      return this.respond(200, envelope(`<rsp:CommandResponse><rsp:CommandId>${commandId}</rsp:CommandId></rsp:CommandResponse>`));
    }

    if (action === ACTION_RECEIVE) {
      const commandId = /CommandId="([^"]+)"/.exec(body)?.[1] ?? '';
      const result = this.state.results.get(commandId);
      if (!result) {
        this.record(action, authScheme, 500);
        return this.respond(500, soapFault(`FakeWsman: unknown CommandId ${commandId}`));
      }
      this.state.results.delete(commandId);
      const b64 = (s: string) => Buffer.from(s, 'utf-8').toString('base64');
      const streams =
        (result.stdout ? `<rsp:Stream Name="stdout" CommandId="${commandId}">${b64(result.stdout)}</rsp:Stream>` : '') +
        (result.stderr ? `<rsp:Stream Name="stderr" CommandId="${commandId}">${b64(result.stderr)}</rsp:Stream>` : '');
      this.record(action, authScheme, 200);
      return this.respond(
        200,
        envelope(
          `<rsp:ReceiveResponse>${streams}<rsp:CommandState CommandId="${commandId}" State="${STATE_DONE}">` +
            `<rsp:ExitCode>${result.exitCode}</rsp:ExitCode></rsp:CommandState></rsp:ReceiveResponse>`,
        ),
      );
    }

    if (action === ACTION_DELETE) {
      this.record(action, authScheme, 200);
      return this.respond(200, envelope(''));
    }

    this.record(action, authScheme, 500);
    return this.respond(500, soapFault(`FakeWsman: unsupported action ${action}`));
  }
}

/** A request to an address no fake answers on: always ECONNREFUSED, never a real connection. */
class RefusedRequest extends FakeWsmanRequest {}

function isLoopback(host: string | undefined): boolean {
  if (!host) return true;
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^(::ffff:)?127\./.test(h);
}

/**
 * Intercepts http/https requests to the fake hosts so the real WinRmClient talks to them.
 * Loopback requests to addresses no fake answers on pass through (supertest keeps working);
 * any other address gets ECONNREFUSED.
 */
export function installFakeWsmanTransport(hosts: FakeWinRmHost[]): FakeWsmanTransportHandle {
  const state: TransportState = { hosts, requests: [], results: new Map(), seq: 0 };

  const make = (scheme: 'http' | 'https', mod: typeof httpModule | typeof httpsModule) => {
    const original = mod.request.bind(mod) as (...a: unknown[]) => unknown;
    return (...args: unknown[]): unknown => {
      let opts: { hostname?: string; host?: string; port?: number | string; headers?: unknown } = {};
      let cb: ((res: FakeWsmanResponse) => void) | undefined;
      for (const a of args) {
        if (typeof a === 'function') cb = a as (res: FakeWsmanResponse) => void;
        else if (typeof a === 'string' || a instanceof URL) {
          const u = new URL(String(a));
          opts = { ...opts, hostname: u.hostname, port: u.port || undefined };
        } else if (a && typeof a === 'object') opts = { ...opts, ...(a as object) };
      }
      const hostname = opts.hostname ?? (opts.host ? String(opts.host).replace(/:\d+$/, '') : undefined);
      const host = hosts.find((h) => h.answersOn(hostname));
      if (host) return new FakeWsmanRequest(state, host, opts, scheme, cb);
      if (isLoopback(hostname)) return original(...args);
      const refused = new FakeWinRmHost({ hostname: hostname ?? 'unknown' }).failAlways('connection-refused');
      return new RefusedRequest(state, refused, opts, scheme, cb);
    };
  };

  const spies = [
    jest.spyOn(httpModule, 'request').mockImplementation(make('http', httpModule) as unknown as typeof httpModule.request),
    jest.spyOn(httpsModule, 'request').mockImplementation(make('https', httpsModule) as unknown as typeof httpsModule.request),
  ];

  return {
    requests: state.requests,
    restore: () => spies.forEach((s) => s.mockRestore()),
  };
}
