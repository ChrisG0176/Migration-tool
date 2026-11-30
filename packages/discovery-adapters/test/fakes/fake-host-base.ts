/**
 * Shared behaviour for FakeHyperVHost / FakeWinRmHost and FakeSshHost / FakePhysicalHost:
 * scripted responses, configurable transport failures, a command log, and the source-host
 * read-only guard (ADR-009 §1 and §5).
 */
import type { CommandClassification } from './command-guard';

/** Transport-level failures a fake host can simulate. */
export type FakeFailureKind =
  /** Credentials rejected (WinRM HTTP 401 / SSH "All configured authentication methods failed"). */
  | 'auth'
  /** Request or handshake timed out. Simulated immediately, no real waiting. */
  | 'timeout'
  /** TCP connection refused (ECONNREFUSED). */
  | 'connection-refused'
  /** WinRM only: the WS-Man endpoint answered with HTTP 500. */
  | 'http-error'
  /** SSH only: the connection never becomes ready and never errors (use fake timers to drive the caller's own timeout). */
  | 'hang';

export const FAKE_FAILURE_KINDS: readonly FakeFailureKind[] = ['auth', 'timeout', 'connection-refused', 'http-error', 'hang'];

/** What the fake host returns for a matched command. */
export interface FakeResponse {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Convenience: serialised to stdout with JSON.stringify (what `ConvertTo-Json` would print). */
  json?: unknown;
  /** Fail the transport for this command instead of answering. */
  fail?: FakeFailureKind;
}

/**
 * How a rule selects a command:
 * - RegExp: tested against the full script/command text.
 * - string: a script id. Matches when the script contains the marker `# pwt-script-id: <id>`
 *   (or `pwt-script-id=<id>`), or when the trimmed script equals the string exactly.
 * - function: arbitrary predicate.
 */
export type CommandMatcher = RegExp | string | ((command: string) => boolean);

export interface FakeRule {
  matcher: CommandMatcher;
  response: FakeResponse | ((command: string) => FakeResponse);
  /** Remaining uses; undefined = unlimited. */
  remaining?: number;
  label: string;
}

export type CommandOutcome = 'ok' | 'failed' | 'blocked' | 'unmatched';

export interface CommandLogEntry {
  seq: number;
  host: string;
  transport: string;
  command: string;
  outcome: CommandOutcome;
  exitCode?: number;
  /** 'host-key-rejected': the client's hostVerifier refused the SSH host key (no credential sent). */
  failure?: FakeFailureKind | 'host-key-rejected';
  rule?: string;
  violations?: string[];
}

export interface ReadOnlyViolation {
  host: string;
  transport: string;
  command: string;
  violations: string[];
}

/** Thrown (or delivered as a transport error) when a fake host simulates a failure. */
export class FakeTransportError extends Error {
  constructor(
    message: string,
    public readonly kind: FakeFailureKind,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'FakeTransportError';
  }
}

/** Thrown when a write/destructive command reaches a host in read-only (source) mode. */
export class ReadOnlyViolationError extends Error {
  readonly code = 'E_FAKE_HOST_READ_ONLY';
  constructor(public readonly violation: ReadOnlyViolation) {
    super(
      `[fake-host] Non read-only command sent to source host '${violation.host}' (${violation.transport}): ` +
        `${violation.violations.join('; ')}. Source VMs and physical servers must never be modified (ADR-009).`,
    );
    this.name = 'ReadOnlyViolationError';
  }
}

export type HostRole = 'source' | 'target' | 'staging';

export interface FakeHostOptions {
  /** Primary name; also accepted as an address. */
  hostname: string;
  /** Additional addresses (IP, FQDN) the host answers on. */
  addresses?: string[];
  /** Defaults to 'source', which enforces read-only. */
  role?: HostRole;
  /** Defaults to true for 'source', false otherwise. Source hosts cannot be made writable. */
  readOnly?: boolean;
  /** Extra commands to treat as read-only for this host (exact cmdlet names or command prefixes). */
  extraReadOnly?: string[];
  /** When set, the transport rejects other credentials with an `auth` failure. */
  credentials?: { username: string; password?: string; privateKey?: string; domain?: string };
  /** Throw (and fail the test) when a command has no scripted response. Default false: exit code 1 + stderr. */
  failOnUnmatched?: boolean;
}

// ----- per-test-file violation registry ------------------------------------------------------

const pendingViolations: ReadOnlyViolation[] = [];

declare const afterEach: ((fn: () => void) => void) | undefined;
if (typeof afterEach === 'function') {
  // Fails the test even when the code under test swallowed the ReadOnlyViolationError.
  afterEach(() => {
    const v = pendingViolations.splice(0, pendingViolations.length);
    if (v.length > 0) {
      throw new Error(
        `[fake-host] ${v.length} non read-only command(s) reached a source host during this test:\n` +
          v.map((x) => `  - ${x.host} (${x.transport}): ${x.violations.join('; ')}\n    ${firstLine(x.command)}`).join('\n') +
          '\nIf the test provokes this on purpose, call host.takeViolations() before it ends.',
      );
    }
  });
}

function firstLine(s: string): string {
  const line = s.trim().split('\n')[0] ?? '';
  return line.length > 160 ? line.slice(0, 157) + '...' : line;
}

function matcherLabel(m: CommandMatcher): string {
  if (m instanceof RegExp) return m.toString();
  if (typeof m === 'string') return `id:${m}`;
  return m.name ? `fn:${m.name}` : 'fn';
}

export function commandMatches(matcher: CommandMatcher, command: string): boolean {
  if (matcher instanceof RegExp) {
    matcher.lastIndex = 0;
    return matcher.test(command);
  }
  if (typeof matcher === 'function') return matcher(command);
  const escaped = matcher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`pwt-script-id[:=]\\s*${escaped}(\\s|$)`).test(command) || command.trim() === matcher.trim();
}

export interface ExecuteResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** What a host answers for one command: a result, or a simulated transport failure. */
export type ResolvedCommand = { result: ExecuteResult; label: string } | { fail: FakeFailureKind; label: string };

/** Turns a scripted FakeResponse into a ResolvedCommand. */
export function applyResponse(response: FakeResponse | ((command: string) => FakeResponse), command: string, label: string): ResolvedCommand {
  const resp = typeof response === 'function' ? response(command) : response;
  if (resp.fail) return { fail: resp.fail, label };
  const stdout = resp.json !== undefined ? JSON.stringify(resp.json, null, 2) : resp.stdout ?? '';
  return { result: { stdout, stderr: resp.stderr ?? '', exitCode: resp.exitCode ?? 0 }, label };
}

export abstract class FakeHostBase {
  readonly hostname: string;
  readonly addresses: string[];
  readonly role: HostRole;
  readonly readOnly: boolean;
  readonly commandLog: CommandLogEntry[] = [];
  readonly violations: ReadOnlyViolation[] = [];
  /** Connection/authentication attempts seen by the transport (one per WinRM request auth or SSH connect). */
  authAttempts = 0;
  /** Total transport requests (WinRM HTTP requests or SSH connects). */
  transportRequests = 0;

  protected readonly rules: FakeRule[] = [];
  private failures: Array<{ kind: FakeFailureKind; remaining: number }> = [];
  private seq = 0;

  protected constructor(protected readonly options: FakeHostOptions) {
    this.hostname = options.hostname;
    this.addresses = [options.hostname, ...(options.addresses ?? [])].map((a) => a.toLowerCase());
    this.role = options.role ?? 'source';
    if (this.role === 'source' && options.readOnly === false) {
      throw new Error('[fake-host] A source host cannot be made writable (ADR-009 §1).');
    }
    this.readOnly = options.readOnly ?? this.role === 'source';
  }

  protected abstract classify(command: string, extraReadOnly: string[]): CommandClassification;
  protected abstract readonly transportName: string;

  answersOn(address: string | undefined): boolean {
    return !!address && this.addresses.includes(address.toLowerCase());
  }

  // ----- scripting --------------------------------------------------------------------------

  /** Adds a scripted response. Later rules take precedence over earlier ones. */
  on(matcher: CommandMatcher, response: FakeResponse | ((command: string) => FakeResponse), times?: number): this {
    this.rules.push({ matcher, response, remaining: times, label: matcherLabel(matcher) });
    return this;
  }

  /** Shortcut for `on(matcher, { json })`. */
  onJson(matcher: CommandMatcher, json: unknown, times?: number): this {
    return this.on(matcher, { json }, times);
  }

  // ----- failures ---------------------------------------------------------------------------

  /** The next `count` transport operations fail with `kind`. */
  failNext(kind: FakeFailureKind, count = 1): this {
    this.failures.push({ kind, remaining: count });
    return this;
  }

  /** Every transport operation fails with `kind` until clearFailures(). */
  failAlways(kind: FakeFailureKind): this {
    this.failures.push({ kind, remaining: Number.POSITIVE_INFINITY });
    return this;
  }

  clearFailures(): this {
    this.failures = [];
    return this;
  }

  /** Returns the next pending transport failure without consuming it. */
  peekTransportFailure(): FakeFailureKind | undefined {
    return this.failures[0]?.kind;
  }

  /** Consumes and returns the next pending transport failure, if any. */
  takeTransportFailure(): FakeFailureKind | undefined {
    const f = this.failures[0];
    if (!f) return undefined;
    f.remaining -= 1;
    if (f.remaining <= 0) this.failures.shift();
    return f.kind;
  }

  /**
   * Returns true when the given credentials are accepted (always true when none are configured).
   * Pass `'username-only'` when the transport cannot verify the secret (NTLM: the fake does not
   * recompute the NTLMv2 proof).
   */
  credentialsAccepted(username: string | undefined, secret: { password?: string; privateKey?: string } | 'username-only'): boolean {
    const c = this.options.credentials;
    if (!c) return true;
    const strip = (u?: string) => (u ?? '').replace(/^.*\\/, '').toLowerCase();
    if (strip(username) !== strip(c.username)) return false;
    if (secret === 'username-only') return true;
    if (secret.password !== undefined && c.password !== undefined && secret.password === c.password) return true;
    if (secret.privateKey !== undefined && c.privateKey !== undefined && secret.privateKey === c.privateKey) return true;
    return false;
  }

  // ----- execution --------------------------------------------------------------------------

  /**
   * Runs a command against the scripted host. Enforces the read-only guard, applies the
   * matching rule and records the command. Throws FakeTransportError for a rule with `fail`
   * and ReadOnlyViolationError for a blocked command.
   */
  execute(command: string, transport = this.transportName): ExecuteResult {
    const seq = ++this.seq;
    if (this.readOnly) {
      const c = this.classify(command, this.options.extraReadOnly ?? []);
      if (!c.readOnly) {
        const violation: ReadOnlyViolation = { host: this.hostname, transport, command, violations: c.violations };
        this.violations.push(violation);
        pendingViolations.push(violation);
        this.commandLog.push({ seq, host: this.hostname, transport, command, outcome: 'blocked', violations: c.violations });
        throw new ReadOnlyViolationError(violation);
      }
    }

    const resolved = this.resolve(command);
    if (!resolved) {
      this.commandLog.push({ seq, host: this.hostname, transport, command, outcome: 'unmatched', exitCode: 1 });
      if (this.options.failOnUnmatched) {
        throw new Error(`[fake-host] No scripted response on '${this.hostname}' for: ${firstLine(command)}`);
      }
      return { stdout: '', stderr: `FakeHost(${this.hostname}): no scripted response for command`, exitCode: 1 };
    }
    if ('fail' in resolved) {
      this.commandLog.push({ seq, host: this.hostname, transport, command, outcome: 'failed', failure: resolved.fail, rule: resolved.label });
      throw this.failureError(resolved.fail);
    }
    const { result, label } = resolved;
    this.commandLog.push({ seq, host: this.hostname, transport, command, outcome: result.exitCode === 0 ? 'ok' : 'failed', exitCode: result.exitCode, rule: label });
    return result;
  }

  /**
   * Produces the answer for a command that passed the read-only guard. The default applies the
   * scripted rules to the whole command text; subclasses (FakeSshHost) add sudo and shell
   * semantics. Returns undefined when nothing answers (logged as 'unmatched').
   */
  protected resolve(command: string): ResolvedCommand | undefined {
    const rule = this.takeRule(command);
    if (!rule) return undefined;
    return applyResponse(rule.response, command, rule.label);
  }

  /** Finds the rule for a command and consumes one use of it. */
  protected takeRule(command: string): FakeRule | undefined {
    const rule = this.findRule(command);
    if (rule && rule.remaining !== undefined) rule.remaining -= 1;
    return rule;
  }

  /** Builds the error a real transport would raise for this failure kind. */
  abstract failureError(kind: FakeFailureKind, ctx?: { port?: number; timeoutMs?: number }): FakeTransportError;

  /** Records a transport-level failure (no command reached the host). */
  recordTransportFailure(kind: FakeFailureKind | 'host-key-rejected', transport = this.transportName, command = '<connect>'): void {
    this.commandLog.push({ seq: ++this.seq, host: this.hostname, transport, command, outcome: 'failed', failure: kind });
  }

  private findRule(command: string): FakeRule | undefined {
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i];
      if (r.remaining !== undefined && r.remaining <= 0) continue;
      if (commandMatches(r.matcher, command)) return r;
    }
    return undefined;
  }

  // ----- assertions -------------------------------------------------------------------------

  /** Commands that actually reached the host (excludes blocked commands and connect failures). */
  executedCommands(): string[] {
    return this.commandLog.filter((e) => e.outcome !== 'blocked' && e.command !== '<connect>').map((e) => e.command);
  }

  countRuns(matcher: CommandMatcher): number {
    return this.executedCommands().filter((c) => commandMatches(matcher, c)).length;
  }

  ran(matcher: CommandMatcher): boolean {
    return this.countRuns(matcher) > 0;
  }

  unmatchedCommands(): string[] {
    return this.commandLog.filter((e) => e.outcome === 'unmatched').map((e) => e.command);
  }

  /**
   * Returns and acknowledges this host's read-only violations so the afterEach check does not
   * fail the test. Use only in tests that provoke a violation on purpose.
   */
  takeViolations(): ReadOnlyViolation[] {
    const mine = this.violations.splice(0, this.violations.length);
    for (const v of mine) {
      const idx = pendingViolations.indexOf(v);
      if (idx >= 0) pendingViolations.splice(idx, 1);
    }
    return mine;
  }

  /** Throws if any command that reached this host was not read-only (useful for target/staging hosts too). */
  assertOnlyReadOnlyCommands(): void {
    const bad = this.executedCommands()
      .map((c) => ({ c, r: this.classify(c, this.options.extraReadOnly ?? []) }))
      .filter((x) => !x.r.readOnly);
    if (bad.length > 0 || this.violations.length > 0) {
      throw new Error(
        `[fake-host] '${this.hostname}' received non read-only commands: ` +
          [...bad.map((b) => b.r.violations.join('; ')), ...this.violations.map((v) => v.violations.join('; '))].join(' | '),
      );
    }
  }

  reset(): this {
    this.commandLog.length = 0;
    this.takeViolations();
    this.failures = [];
    this.authAttempts = 0;
    this.transportRequests = 0;
    return this;
  }
}
