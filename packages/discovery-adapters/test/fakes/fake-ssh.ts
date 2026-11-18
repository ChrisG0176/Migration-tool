/**
 * FakeSshHost / FakePhysicalHost — a scripted Linux (or any SSH) host at the ssh2 transport boundary.
 *
 * `installFakeSshTransport(hosts)` replaces `require('ssh2').Client` with `FakeSsh2Client`, which
 * implements the parts of the ssh2 Client API the adapters use (`connect`, `on('ready'|'error'|
 * 'close'|'end')`, `exec(cmd, [opts], cb)`, `end`, `destroy`) and emits the same events and error
 * shapes as ssh2. `SshAdapter` and `WmiAdapter` (which also uses ssh2) run unmodified.
 *
 * Source hosts default to read-only: any write command (rm, dd of=, mkfs, shutdown, reboot,
 * poweroff, systemctl stop/disable, redirection to a file, ...) is refused AND fails the test.
 */
import { EventEmitter } from 'events';
import { classifyShell, CommandClassification } from './command-guard';
import {
  FakeFailureKind,
  FakeHostBase,
  FakeHostOptions,
  FakeTransportError,
  ReadOnlyViolationError,
} from './fake-host-base';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ssh2Module = require('ssh2') as { Client: new () => unknown };

export class FakeSshHost extends FakeHostBase {
  protected readonly transportName: string = 'ssh';

  constructor(options: FakeHostOptions) {
    super(options);
  }

  protected classify(command: string, extraReadOnly: string[]): CommandClassification {
    return classifyShell(command, extraReadOnly);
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
}

/** A physical server reached over SSH. Same behaviour as FakeSshHost; the name matches ADR-009 §5. */
export class FakePhysicalHost extends FakeSshHost {}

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
}

interface Ssh2ConnectConfig {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  privateKey?: string | Buffer;
  passphrase?: string;
  readyTimeout?: number;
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
    this.connects.push({
      host: address,
      port,
      username: cfg.username,
      auth: cfg.privateKey ? 'privateKey' : cfg.password !== undefined ? 'password' : 'none',
    });
    let host = this.hosts.find((h) => h.answersOn(address));
    if (!host) host = new FakeSshHost({ hostname: address }).failAlways('connection-refused');
    this.host = host;

    setImmediate(() => {
      const h = this.host!;
      h.transportRequests += 1;
      h.authAttempts += 1;
      const failure = h.takeTransportFailure();
      if (failure === 'hang') {
        h.recordTransportFailure(failure, 'ssh');
        return; // never ready, never errors: the caller's own timer has to fire
      }
      if (failure) {
        h.recordTransportFailure(failure, 'ssh');
        this.emit('error', h.failureError(failure, { port }));
        return;
      }
      const privateKey = cfg.privateKey !== undefined ? String(cfg.privateKey) : undefined;
      if (!h.credentialsAccepted(cfg.username, { password: cfg.password, privateKey })) {
        h.recordTransportFailure('auth', 'ssh');
        this.emit('error', h.failureError('auth', { port }));
        return;
      }
      this.connected = true;
      this.emit('ready');
    });
    return this;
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
  restore(): void;
}

/** Replaces `ssh2.Client` with FakeSsh2Client bound to `hosts`. Restored by `restore()` or `jest.restoreAllMocks()`. */
export function installFakeSshTransport(hosts: FakeSshHost[]): FakeSshTransportHandle {
  const connects: FakeSshConnectRecord[] = [];
  const spy = jest
    .spyOn(ssh2Module, 'Client')
    .mockImplementation((() => new FakeSsh2Client(hosts, connects)) as unknown as () => unknown);
  return { connects, restore: () => spy.mockRestore() };
}
