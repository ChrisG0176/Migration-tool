/**
 * FakeSshHost / FakePhysicalHost — a scripted Linux (or any SSH) host at the ssh2 transport boundary.
 *
 * `installFakeSshTransport(hosts)` replaces `require('ssh2').Client` with `FakeSsh2Client`, and
 * `fakeSsh2ClientFactory(hosts)` returns the same client for adapters with an injectable client
 * factory. FakeSsh2Client implements the parts of the ssh2 Client API the adapters use
 * (`connect`, `on('handshake'|'ready'|'error'|'close'|'end')`, `exec(cmd, [opts], cb)`, `end`,
 * `destroy`) and emits the same events and error shapes as ssh2 1.x. `SshAdapter` and `WmiAdapter`
 * (which also uses ssh2) run unmodified.
 *
 * M2 additions (ADR-013, IMPLEMENTATION_PLAN.md §4b):
 * - Host keys: every host has a deterministic fake ed25519 host key blob. `connect()` calls
 *   `config.hostVerifier` (sync boolean or callback form, optional `hostHash`) BEFORE any
 *   authentication, exactly like ssh2; a rejection emits ssh2's
 *   `Error('Host denied (verification failed)')` with `level: 'handshake'` and no credential is
 *   offered (`host.authAttempts`, `host.lastOfferedPassword` stay untouched). `rotateHostKey()`
 *   simulates a rotation or a man-in-the-middle.
 * - `sudo: 'nopasswd' | 'password-required' | 'absent'` simulates `sudo -n`.
 * - `shell: 'interpret'` answers each statement of a batched script separately (see fake-shell.ts),
 *   from `on()` rules, `commands` prefix fixtures and a small virtual filesystem (`files`/`dirs`).
 *
 * Source hosts default to read-only: any write command (rm, dd of=, mkfs, shutdown, reboot,
 * poweroff, systemctl stop/disable, redirection to a file, sudo outside the read-only allow-list,
 * ...) is refused AND fails the test.
 */
import { createHash, getHashes } from 'crypto';
import { EventEmitter } from 'events';
import { classifyShell, CommandClassification } from './command-guard';
import {
  applyResponse,
  CommandMatcher,
  FakeFailureKind,
  FakeHostBase,
  FakeHostOptions,
  FakeResponse,
  FakeTransportError,
  ReadOnlyViolationError,
  ResolvedCommand,
} from './fake-host-base';
import { interpretShell, parseShellScript, SimpleResult, UnsupportedShellError, VirtualFs } from './fake-shell';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ssh2Module = require('ssh2') as { Client: new () => unknown };

// =============================================================================================
// Host keys (ADR-013)
// =============================================================================================

function sshString(data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, data]);
}

/**
 * A deterministic, structurally valid ssh-ed25519 public host key blob (SSH wire format:
 * string "ssh-ed25519", string <32 bytes>). The 32 bytes are SHA-256 of the seed, so the same seed
 * always gives the same key and fingerprint. It is NOT a usable key; it only has the right shape.
 */
export function fakeHostKeyBlob(seed: string): Buffer {
  const pub = createHash('sha256').update(`pwt-fake-host-key:${seed}`).digest();
  return Buffer.concat([sshString(Buffer.from('ssh-ed25519')), sshString(pub)]);
}

/** OpenSSH fingerprint of a raw host key blob: `SHA256:<base64 without padding>` (ADR-013). */
export function fingerprintOf(blob: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
}

// =============================================================================================
// Host
// =============================================================================================

/** How `sudo -n` behaves on the host. */
export type FakeSudoMode =
  /** NOPASSWD rule: `sudo -n <cmd>` runs `<cmd>`. */
  | 'nopasswd'
  /** `sudo: a password is required`, exit 1 (sudo -n never prompts). */
  | 'password-required'
  /** sudo is not installed: `command not found`, exit 127. */
  | 'absent';

/**
 * What a command gets when nothing answers it:
 * - 'error' (default): exit 1 with a `FakeHost(...)` stderr, logged as unmatched.
 * - 'empty-ok': empty output, exit 0 (handy for "every other read-only command succeeds").
 * - 'not-found': `bash: line 1: <cmd>: command not found`, exit 127 (tool not installed).
 * - 'fail-test': throws, so the test fails and names the command.
 */
export type FakeUnmatchedPolicy = 'error' | 'empty-ok' | 'not-found' | 'fail-test';

/** A fixture value: a plain string is stdout with exit 0. */
export type FakeCommandFixture = string | FakeResponse;

/**
 * Per-command fixtures. Record keys are command PREFIXES (the statement equals the key or starts
 * with `key + ' '`; the longest key wins), e.g. `{ 'uname -s': 'Linux\n', lsblk: { json: {...} } }`.
 * The array form also accepts RegExp / predicate matchers (string entries are prefixes too).
 */
export type FakeCommandFixtures = Record<string, FakeCommandFixture> | Array<[CommandMatcher, FakeCommandFixture]>;

export interface FakeSshHostOptions extends FakeHostOptions {
  /** Raw host key blob, or a seed for fakeHostKeyBlob(). Default: seed `<hostname>#0`. */
  hostKey?: Buffer | string;
  /** Simulate `sudo -n`. Undefined: no simulation in 'whole' mode; treated as 'nopasswd' when interpreting. */
  sudo?: FakeSudoMode;
  /**
   * 'whole' (default): rules match the whole exec text (M0 behaviour).
   * 'interpret': each statement of a batched script is answered separately; scripts the
   * interpreter cannot model fall back to whole-exec rules.
   */
  shell?: 'whole' | 'interpret';
  /** Per-statement fixtures (interpret mode, and single-command execs in whole mode as a fallback). */
  commands?: FakeCommandFixtures;
  /** Virtual files for `cat`, `test -f`, `ls` (interpret mode). */
  files?: Record<string, string>;
  /** Virtual directories for `test -d`, `ls` (interpret mode), e.g. '/sys/firmware/efi'. */
  dirs?: string[];
  /** Default 'error' (or 'fail-test' when failOnUnmatched is set). */
  unmatched?: FakeUnmatchedPolicy;
}

export interface FakeStatementLogEntry {
  /** The statement as the interpreter saw it (env prefix and redirections removed). */
  statement: string;
  /** 'rule:<label>' | 'fixture:<key>' | 'sudo-refused' | 'unmatched' | 'builtin-fs' */
  answeredBy: string;
}

export class FakeSshHost extends FakeHostBase {
  protected readonly transportName: string = 'ssh';
  declare protected readonly options: FakeSshHostOptions;

  /** Host key verifications performed (hostVerifier calls). */
  hostKeyChecks = 0;
  /** Connections aborted because hostVerifier rejected the key. */
  hostKeyRejections = 0;
  /** Credentials offered by the client (only counted once the host key was accepted). */
  lastOfferedUsername?: string;
  lastOfferedAuth?: 'password' | 'privateKey' | 'none';
  /** Test-only value the client offered last. Never a real secret: tests use fake credentials. */
  lastOfferedPassword?: string;
  /** Every external command the interpreter answered or failed to answer, across execs. */
  readonly statementLog: FakeStatementLogEntry[] = [];

  private hostKeyBlob: Buffer;
  private hostKeyGeneration = 0;
  private readonly fixtures: Array<[CommandMatcher, FakeCommandFixture]>;
  readonly fs: VirtualFs;

  constructor(options: FakeSshHostOptions) {
    super(options);
    this.hostKeyBlob = FakeSshHost.toBlob(options.hostKey, `${options.hostname}#0`);
    const c = options.commands ?? [];
    this.fixtures = Array.isArray(c) ? [...c] : Object.entries(c);
    this.fs = new VirtualFs(options.files, options.dirs);
  }

  private static toBlob(key: Buffer | string | undefined, fallbackSeed: string): Buffer {
    if (Buffer.isBuffer(key)) return Buffer.from(key);
    return fakeHostKeyBlob(key ?? fallbackSeed);
  }

  // ----- host key ---------------------------------------------------------------------------

  /** The raw host key blob ssh2 would pass to hostVerifier. */
  get hostKey(): Buffer {
    return Buffer.from(this.hostKeyBlob);
  }

  /** `SHA256:<base64>` fingerprint of the current host key. */
  get hostKeyFingerprint(): string {
    return fingerprintOf(this.hostKeyBlob);
  }

  /** Replaces the host key (rotation or MITM). Returns the new fingerprint. */
  rotateHostKey(newKey?: Buffer | string): string {
    this.hostKeyGeneration += 1;
    this.hostKeyBlob = FakeSshHost.toBlob(newKey, `${this.hostname}#${this.hostKeyGeneration}`);
    return this.hostKeyFingerprint;
  }

  // ----- sudo / fixtures --------------------------------------------------------------------

  get sudoMode(): FakeSudoMode | undefined {
    return this.options.sudo;
  }

  /** Adds per-statement fixtures (same semantics as the `commands` option; later entries win ties). */
  fixture(matcher: CommandMatcher, value: FakeCommandFixture): this {
    this.fixtures.push([matcher, value]);
    return this;
  }

  /** Statements (interpret mode) that matched `matcher`. */
  ranStatement(matcher: RegExp | string): boolean {
    return this.statementLog.some((e) => {
      if (typeof matcher === 'string') return e.statement === matcher || e.statement.startsWith(matcher + ' ');
      matcher.lastIndex = 0;
      return matcher.test(e.statement);
    });
  }

  /** Statements nothing answered (the unmatched policy applied). */
  get unmatchedStatements(): string[] {
    return this.statementLog.filter((e) => e.answeredBy === 'unmatched').map((e) => e.statement);
  }

  protected classify(command: string, extraReadOnly: string[]): CommandClassification {
    return classifyShell(command, extraReadOnly);
  }

  protected resolve(command: string): ResolvedCommand | undefined {
    const mode = this.options.shell ?? 'whole';
    if (mode === 'whole') {
      // sudo semantics also apply to a single `sudo -n <cmd>` exec when a sudo mode is configured.
      if (this.options.sudo && /^\s*(\w+=\S*\s+)*sudo\s/.test(command)) {
        const single = this.tryParse(command);
        if (single && single.length === 1) return this.interpret(single);
      }
      const whole = super.resolve(command);
      if (whole || this.fixtures.length === 0) return whole;
      const parsed = this.tryParse(command);
      return parsed && parsed.length === 1 ? this.interpret(parsed) : undefined;
    }
    const parsed = this.tryParse(command);
    if (parsed) {
      try {
        return this.interpret(parsed);
      } catch (e) {
        if (!(e instanceof UnsupportedShellError)) throw e;
      }
    }
    // The interpreter cannot model this script: whole-exec rules, then the unmatched policy.
    const whole = super.resolve(command);
    if (whole) return whole;
    const policy = this.unmatchedResult(command, [command.trim().split(/\s+/)[0] ?? '']);
    return policy && { result: policy, label: 'unmatched-policy' };
  }

  private tryParse(command: string) {
    try {
      return parseShellScript(command);
    } catch (e) {
      if (e instanceof UnsupportedShellError) return undefined;
      throw e;
    }
  }

  private interpret(statements: ReturnType<typeof parseShellScript>): ResolvedCommand {
    const r = interpretShell(statements, {
      fs: this.fs,
      resolveExternal: (text, words) => this.resolveStatement(text, words),
      unmatched: (text, words) => {
        this.statementLog.push({ statement: text, answeredBy: 'unmatched' });
        return this.unmatchedResult(text, words) ?? this.defaultUnmatched(words);
      },
    });
    if (r.fail) return { fail: r.fail as FakeFailureKind, label: 'shell' };
    return { result: { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }, label: 'shell' };
  }

  /** Answers one external command: sudo, then `on()` rules, then fixtures. */
  private resolveStatement(text: string, words: string[], logAs?: string): SimpleResult | { fail: string } | undefined {
    const expanded = words.join(' ');
    const logged = logAs ?? expanded;
    if (words[0] === 'sudo') {
      const mode = this.options.sudo ?? 'nopasswd';
      if (mode === 'absent') {
        this.statementLog.push({ statement: logged, answeredBy: 'sudo-refused' });
        return { stdout: '', stderr: 'bash: line 1: sudo: command not found\n', exitCode: 127 };
      }
      if (words[1] !== '-n') {
        // Only reachable on non-source hosts: the guard refuses sudo without -n on source hosts.
        this.statementLog.push({ statement: logged, answeredBy: 'sudo-refused' });
        return { stdout: '', stderr: 'sudo: a terminal is required to read the password; either use the -S option to read from standard input or configure an askpass helper\n', exitCode: 1 };
      }
      if (mode === 'password-required') {
        this.statementLog.push({ statement: logged, answeredBy: 'sudo-refused' });
        return { stdout: '', stderr: 'sudo: a password is required\n', exitCode: 1 };
      }
      const full = this.answerFromScript(text, expanded, logged);
      if (full) return full;
      const inner = words.slice(words[2] === '--' ? 3 : 2);
      return this.resolveStatement(inner.join(' '), inner, logged);
    }
    return this.answerFromScript(text, expanded, logged);
  }

  private answerFromScript(text: string, expanded: string, logged: string): SimpleResult | { fail: string } | undefined {
    const rule = this.takeRule(text) ?? (expanded !== text ? this.takeRule(expanded) : undefined);
    if (rule) {
      this.statementLog.push({ statement: logged, answeredBy: `rule:${rule.label}` });
      // Evaluate a function response once (it may count calls).
      const resp = typeof rule.response === 'function' ? rule.response(text) : rule.response;
      return withJsonNewline(resp, toSimple(applyResponse(resp, text, rule.label)));
    }
    const fx = this.findFixture(expanded) ?? (expanded !== text ? this.findFixture(text) : undefined);
    if (fx) {
      this.statementLog.push({ statement: logged, answeredBy: `fixture:${fx.label}` });
      const value = typeof fx.value === 'string' ? { stdout: fx.value } : fx.value;
      return withJsonNewline(value, toSimple(applyResponse(value, text, fx.label)));
    }
    return undefined;
  }

  private findFixture(text: string): { value: FakeCommandFixture; label: string } | undefined {
    let best: { value: FakeCommandFixture; label: string; len: number } | undefined;
    for (let i = this.fixtures.length - 1; i >= 0; i--) {
      const [m, value] = this.fixtures[i];
      if (typeof m === 'string') {
        if ((text === m || text.startsWith(m + ' ')) && (!best || m.length > best.len)) best = { value, label: m, len: m.length };
      } else if (!best) {
        const hit = m instanceof RegExp ? ((m.lastIndex = 0), m.test(text)) : m(text);
        if (hit) best = { value, label: m instanceof RegExp ? m.toString() : 'fn', len: -1 };
      }
    }
    // A prefix match beats a regex match found later in the scan.
    return best && { value: best.value, label: best.label };
  }

  private unmatchedResult(text: string, words: string[]): SimpleResult | undefined {
    const policy = this.options.unmatched ?? (this.options.failOnUnmatched ? 'fail-test' : 'error');
    switch (policy) {
      case 'empty-ok':
        return { stdout: '', stderr: '', exitCode: 0 };
      case 'not-found':
        return { stdout: '', stderr: `bash: line 1: ${words[0]}: command not found\n`, exitCode: 127 };
      case 'fail-test':
        throw new Error(`[fake-host] No scripted response on '${this.hostname}' for statement: ${text}`);
      default:
        return undefined;
    }
  }

  private defaultUnmatched(words: string[]): SimpleResult {
    return { stdout: '', stderr: `FakeHost(${this.hostname}): no scripted response for '${words[0] ?? ''}'\n`, exitCode: 1 };
  }

  /** Errors shaped like ssh2's (message and `level`). */
  failureError(kind: FakeFailureKind, ctx: { port?: number } = {}): FakeTransportError {
    let err: FakeTransportError;
    switch (kind) {
      case 'auth':
        err = new FakeTransportError('All configured authentication methods failed', kind);
        (err as unknown as { level: string }).level = 'client-authentication';
        return err;
      case 'timeout':
      case 'hang':
        err = new FakeTransportError('Timed out while waiting for handshake', kind, 'ETIMEDOUT');
        (err as unknown as { level: string }).level = 'client-timeout';
        return err;
      case 'connection-refused':
        err = new FakeTransportError(`connect ECONNREFUSED ${this.hostname}:${ctx.port ?? 22}`, kind, 'ECONNREFUSED');
        (err as unknown as { level: string }).level = 'client-socket';
        return err;
      case 'http-error':
        err = new FakeTransportError('Connection lost before handshake', kind);
        (err as unknown as { level: string }).level = 'client-socket';
        return err;
    }
  }

  reset(): this {
    super.reset();
    this.hostKeyChecks = 0;
    this.hostKeyRejections = 0;
    this.lastOfferedUsername = undefined;
    this.lastOfferedAuth = undefined;
    this.lastOfferedPassword = undefined;
    this.statementLog.length = 0;
    return this;
  }
}

function toSimple(r: ResolvedCommand): SimpleResult | { fail: string } {
  return 'fail' in r ? { fail: r.fail } : r.result;
}

/**
 * Inside a batched script a `json` answer ends with a newline, like the output of lsblk -J / ip -j,
 * so the next section marker starts on its own line. (Whole-exec answers keep the M0 behaviour.)
 */
function withJsonNewline(response: FakeResponse, r: SimpleResult | { fail: string }): SimpleResult | { fail: string } {
  if ('fail' in r) return r;
  return response.json !== undefined && r.stdout && !r.stdout.endsWith('\n') ? { ...r, stdout: r.stdout + '\n' } : r;
}

/** A physical server reached over SSH. Same behaviour as FakeSshHost; the name matches ADR-009 §5. */
export class FakePhysicalHost extends FakeSshHost {}

// =============================================================================================
// ssh2 Client look-alike
// =============================================================================================

/** Stands in for an ssh2 exec channel. */
export class FakeSshChannel extends EventEmitter {
  readonly stderr = new EventEmitter();
  write(): boolean {
    return true;
  }
  end(): this {
    return this;
  }
  close(): this {
    return this;
  }
  signal(): this {
    return this;
  }
  setWindow(): this {
    return this;
  }
}

export interface FakeSshConnectRecord {
  host: string;
  port: number;
  username?: string;
  auth: 'password' | 'privateKey' | 'none';
  /** Present only when the client passed a hostVerifier: whether it accepted the key. */
  hostKeyVerified?: boolean;
}

type VerifyCallback = (permitted?: boolean) => void;

interface Ssh2ConnectConfig {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  privateKey?: string | Buffer;
  passphrase?: string;
  readyTimeout?: number;
  hostHash?: string;
  hostVerifier?: (key: Buffer | string, verify: VerifyCallback) => boolean | void | undefined | unknown;
}

type ExecCallback = (err: Error | undefined, channel: FakeSshChannel) => void;

/** ssh2.Client look-alike bound to a set of fake hosts. */
export class FakeSsh2Client extends EventEmitter {
  private host?: FakeSshHost;
  private connected = false;
  private closed = false;

  constructor(
    private readonly hosts: FakeSshHost[],
    private readonly connects: FakeSshConnectRecord[],
  ) {
    super();
  }

  connect(cfg: Ssh2ConnectConfig): this {
    const address = cfg.host ?? 'localhost';
    const port = cfg.port ?? 22;
    const record: FakeSshConnectRecord = {
      host: address,
      port,
      username: cfg.username,
      auth: cfg.privateKey ? 'privateKey' : cfg.password !== undefined ? 'password' : 'none',
    };
    this.connects.push(record);
    let host = this.hosts.find((h) => h.answersOn(address));
    if (!host) host = new FakeSshHost({ hostname: address }).failAlways('connection-refused');
    this.host = host;

    setImmediate(() => {
      if (this.closed) return;
      const h = this.host!;
      h.transportRequests += 1;
      const failure = h.takeTransportFailure();
      if (failure === 'hang') {
        h.recordTransportFailure(failure, 'ssh');
        return; // never ready, never errors: the caller's own timer has to fire
      }
      // Socket / handshake failures happen before key exchange, so before host key verification.
      if (failure && failure !== 'auth') {
        h.recordTransportFailure(failure, 'ssh');
        this.emit('error', h.failureError(failure, { port }));
        return;
      }
      this.verifyHostKey(cfg, h, record, (accepted) => {
        if (this.closed) return;
        if (!accepted) {
          h.hostKeyRejections += 1;
          h.recordTransportFailure('host-key-rejected', 'ssh');
          // ssh2 1.x: doFatalError(..., 'Host denied (verification failed)', 'handshake', KEY_EXCHANGE_FAILED)
          const err = new Error('Host denied (verification failed)') as Error & { level: string; fatal: boolean };
          err.level = 'handshake';
          err.fatal = true;
          this.emit('error', err);
          this.shutdown();
          return;
        }
        this.emit('handshake', { kex: 'curve25519-sha256', serverHostKey: 'ssh-ed25519', cs: {}, sc: {} });
        // Authentication: the first point where a credential leaves the client.
        h.authAttempts += 1;
        h.lastOfferedUsername = cfg.username;
        h.lastOfferedAuth = record.auth;
        h.lastOfferedPassword = cfg.password;
        const privateKey = cfg.privateKey !== undefined ? String(cfg.privateKey) : undefined;
        if (failure === 'auth' || !h.credentialsAccepted(cfg.username, { password: cfg.password, privateKey })) {
          h.recordTransportFailure('auth', 'ssh');
          this.emit('error', h.failureError('auth', { port }));
          return;
        }
        this.connected = true;
        this.emit('ready');
      });
    });
    return this;
  }

  /** Mirrors ssh2 1.x: optional hostHash (hex digest), sync return or verify callback; only `false` rejects. */
  private verifyHostKey(cfg: Ssh2ConnectConfig, h: FakeSshHost, record: FakeSshConnectRecord, done: (accepted: boolean) => void): void {
    if (typeof cfg.hostVerifier !== 'function') {
      done(true); // ssh2: 'Host accepted by default (no verification)'
      return;
    }
    h.hostKeyChecks += 1;
    const blob = h.hostKey;
    const key = cfg.hostHash && getHashes().includes(cfg.hostHash) ? createHash(cfg.hostHash).update(blob).digest('hex') : blob;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const verify: VerifyCallback = (permitted) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      record.hostKeyVerified = permitted !== false;
      setImmediate(() => done(permitted !== false));
    };
    let ret: unknown;
    try {
      ret = cfg.hostVerifier(key, verify);
    } catch (e) {
      settled = true;
      record.hostKeyVerified = false;
      setImmediate(() => {
        if (!this.closed) this.emit('error', e);
      });
      return;
    }
    if (ret !== undefined) {
      verify(ret as boolean);
      return;
    }
    if (!settled) {
      // Async verifier that never answers: ssh2's readyTimeout fires.
      timer = setTimeout(() => {
        if (settled || this.closed) return;
        settled = true;
        h.recordTransportFailure('timeout', 'ssh');
        this.emit('error', h.failureError('timeout'));
      }, cfg.readyTimeout ?? 20000);
    }
  }

  exec(command: string, optsOrCb: unknown, maybeCb?: ExecCallback): this {
    const cb = (typeof optsOrCb === 'function' ? optsOrCb : maybeCb) as ExecCallback;
    const channel = new FakeSshChannel();
    if (!this.connected || !this.host) {
      setImmediate(() => cb(new Error('Not connected'), channel));
      return this;
    }
    let result: { stdout: string; stderr: string; exitCode: number };
    try {
      result = this.host.execute(command, 'ssh');
    } catch (e) {
      if (e instanceof FakeTransportError || e instanceof ReadOnlyViolationError) {
        setImmediate(() => cb(e as Error, channel));
        return this;
      }
      throw e;
    }
    setImmediate(() => {
      cb(undefined, channel);
      setImmediate(() => {
        if (result.stdout) channel.emit('data', Buffer.from(result.stdout, 'utf-8'));
        if (result.stderr) channel.stderr.emit('data', Buffer.from(result.stderr, 'utf-8'));
        channel.emit('exit', result.exitCode);
        channel.emit('close', result.exitCode, undefined);
      });
    });
    return this;
  }

  end(): this {
    this.shutdown();
    return this;
  }

  destroy(): this {
    this.shutdown();
    return this;
  }

  private shutdown(): void {
    if (this.closed) return;
    this.closed = true;
    const wasConnected = this.connected;
    this.connected = false;
    setImmediate(() => {
      if (wasConnected) this.emit('end');
      this.emit('close');
    });
  }
}

export interface FakeSshTransportHandle {
  /** Every `connect()` production code made (no secrets recorded). */
  readonly connects: FakeSshConnectRecord[];
  /** A client factory for adapters that take one by injection (same routing as the spy). */
  readonly factory: () => FakeSsh2Client;
  restore(): void;
}

/** A client factory bound to `hosts`, for adapters with an injectable ssh2 client factory. */
export function fakeSsh2ClientFactory(hosts: FakeSshHost[]): { factory: () => FakeSsh2Client; connects: FakeSshConnectRecord[] } {
  const connects: FakeSshConnectRecord[] = [];
  return { connects, factory: () => new FakeSsh2Client(hosts, connects) };
}

/** Replaces `ssh2.Client` with FakeSsh2Client bound to `hosts`. Restored by `restore()` or `jest.restoreAllMocks()`. */
export function installFakeSshTransport(hosts: FakeSshHost[]): FakeSshTransportHandle {
  const { connects, factory } = fakeSsh2ClientFactory(hosts);
  const spy = jest.spyOn(ssh2Module, 'Client').mockImplementation(factory as unknown as () => unknown);
  return { connects, factory, restore: () => spy.mockRestore() };
}
