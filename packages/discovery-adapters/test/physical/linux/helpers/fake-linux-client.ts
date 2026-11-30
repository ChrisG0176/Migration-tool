/**
 * Injected ssh2-compatible client for LinuxInventoryAdapter unit tests (no network, no ssh2 socket).
 *
 * It models the ssh2 order of events that matters for ADR-013: the host key is offered to
 * `config.hostVerifier` first; only if it is accepted does the fake look at the credentials
 * (recorded in `authAttempts`). Exec batches are split into the adapter's sections
 * (`pb ID; CMD; pe ID $?`) and every section is answered from a SYNTHETIC fixture.
 *
 * Privilege model: privileged sections (dmidecode, lvs/vgs/pvs, mdadm --detail, sudo check) return the
 * fixture's root output when the fixture user is root or when the command runs through a permitted
 * `sudo -n`; otherwise they fail like the real tools do for a non-root user.
 */
import { EventEmitter } from 'events';
import type { ConnectConfig } from 'ssh2';
import { classifyShell } from '../../../fakes/command-guard';
import type { SshClientLike, SshExecChannelLike } from '../../../../src/adapters/linux-inventory.adapter';
import { isPrivilegedSectionId } from '../../../../src/adapters/linux-inventory.adapter';

export interface SectionOut {
  stdout?: string;
  stderr?: string;
  rc?: number;
}
export type SectionSpec = SectionOut | ((cmd: string) => SectionOut);

export interface LinuxHostFixture {
  /** Always true: these outputs are hand-written, not captured from a real machine. */
  synthetic: true;
  description: string;
  uid: number;
  user: string;
  sudo: 'nopasswd' | 'password-required' | 'not-installed';
  /** Answers for non-privileged sections, by section id. Missing → "command not found". */
  sections: Record<string, SectionSpec>;
  /** Output of privileged sections when run as root, by section id. Missing → tool not installed. */
  privileged: Record<string, SectionOut>;
  /** Replaces the whole exec answer (e.g. a non-POSIX shell that never prints markers). */
  rawExec?: (command: string) => { stdout: string; stderr: string };
}

export type FakeFailure = 'refused' | 'timeout' | 'auth' | 'hang' | 'exec-hang' | 'drop-during-exec';

export interface FakeLinuxHostOptions {
  hostKey?: Buffer;
  failure?: FakeFailure;
}

export const DEFAULT_HOST_KEY = Buffer.from('ssh-ed25519 synthetic-host-key-blob-for-tests-0001', 'utf8');

export class FakeLinuxHost {
  readonly connectConfigs: ConnectConfig[] = [];
  readonly authAttempts: { methods: unknown; password: string | undefined; privateKey: unknown }[] = [];
  readonly execCommands: string[] = [];
  readonly sections: { id: string; cmd: string }[] = [];
  readonly readOnlyViolations: string[] = [];
  hostVerifierCalls = 0;
  clientsCreated = 0;
  clientsEnded = 0;

  constructor(
    readonly fixture: LinuxHostFixture,
    readonly opts: FakeLinuxHostOptions = {},
  ) {}

  get hostKey(): Buffer {
    return this.opts.hostKey ?? DEFAULT_HOST_KEY;
  }

  /** Pass as `clientFactory`. */
  factory = (): SshClientLike => {
    this.clientsCreated++;
    return new FakeSsh2Client(this) as unknown as SshClientLike;
  };

  respond(id: string, cmd: string): SectionOut {
    const f = this.fixture;
    let inner = cmd;
    let viaSudo = false;
    if (cmd.startsWith('sudo ')) {
      if (!cmd.startsWith('sudo -n ')) throw new Error(`fake: interactive sudo would prompt: ${cmd}`);
      viaSudo = true;
      inner = cmd.slice('sudo -n '.length);
      if (f.sudo === 'not-installed') return { rc: 127, stderr: 'bash: sudo: command not found' };
      if (f.sudo === 'password-required') return { rc: 1, stderr: 'sudo: a password is required' };
    }
    const tool = inner.split(' ')[0];
    if (isPrivilegedSectionId(id) || id === 'sudo_check') {
      const out = id === 'sudo_check' ? (f.privileged.dmidecode_serial ? { stdout: '3.5\n', rc: 0 } : undefined) : f.privileged[id];
      if (!out) return viaSudo ? { rc: 1, stderr: `sudo: ${tool}: command not found` } : { rc: 127, stderr: `bash: ${tool}: command not found` };
      if (f.uid !== 0 && !viaSudo) return permissionDenied(tool, inner);
      return out;
    }
    if (viaSudo) throw new Error(`fake: adapter used sudo for a non-privileged section ${id}`);
    const spec = f.sections[id];
    if (!spec) return { rc: 127, stderr: `bash: ${tool}: command not found` };
    return typeof spec === 'function' ? spec(cmd) : spec;
  }

  answer(command: string): { stdout: string; stderr: string } {
    if (this.fixture.rawExec) return this.fixture.rawExec(command);
    const verdict = classifyShell(command);
    if (!verdict.readOnly) this.readOnlyViolations.push(...verdict.violations);
    let stdout = '';
    let stderr = '';
    for (const m of command.matchAll(/^pb (\w+); (.*); pe \1 \$\?$/gm)) {
      const [, id, cmd] = m;
      this.sections.push({ id, cmd });
      const r = this.respond(id, cmd);
      const body = r.stdout ?? '';
      const err = r.stderr ?? '';
      stdout += `@@PWT:B:${id}@@\n${body}\n@@PWT:E:${id}:${r.rc ?? 0}@@\n`;
      stderr += `@@PWT:B:${id}@@\n${err}\n@@PWT:E:${id}@@\n`;
    }
    return { stdout, stderr };
  }
}

function permissionDenied(tool: string, cmd: string): SectionOut {
  switch (tool) {
    case 'dmidecode':
      return { rc: 1, stderr: '/sys/firmware/dmi/tables/smbios_entry_point: Permission denied\n/dev/mem: Permission denied' };
    case 'lvs':
    case 'vgs':
    case 'pvs':
      return { rc: 5, stderr: '  WARNING: Running as a non-root user. Functionality may be unavailable.\n  /run/lock/lvm/P_global:aux: open failed: Permission denied' };
    case 'mdadm':
      return { rc: 1, stderr: `mdadm: cannot open ${cmd.split(' ').pop()}: Permission denied` };
    default:
      return { rc: 1, stderr: `${tool}: Permission denied` };
  }
}

class FakeChannel extends EventEmitter implements SshExecChannelLike {
  readonly stderr = new EventEmitter();
  stdinEnded = false;
  closed = false;
  end(): this {
    this.stdinEnded = true;
    return this;
  }
  close(): this {
    this.closed = true;
    return this;
  }
}

class FakeSsh2Client extends EventEmitter {
  private ready = false;
  constructor(private readonly host: FakeLinuxHost) {
    super();
  }

  connect(config: ConnectConfig): this {
    this.host.connectConfigs.push(config);
    const failure = this.host.opts.failure;
    setImmediate(() => {
      if (failure === 'refused') {
        this.emit('error', Object.assign(new Error(`connect ECONNREFUSED ${config.host}:${config.port}`), { level: 'client-socket', code: 'ECONNREFUSED' }));
        this.emit('close');
        return;
      }
      if (failure === 'timeout') {
        this.emit('error', Object.assign(new Error('Timed out while waiting for handshake'), { level: 'client-timeout' }));
        this.emit('close');
        return;
      }
      if (failure === 'hang') return;
      // Key exchange: host key verification happens before any USERAUTH request.
      this.host.hostVerifierCalls++;
      const verifier = config.hostVerifier as ((key: Buffer) => boolean) | undefined;
      const accepted = verifier ? verifier(this.host.hostKey) : true;
      if (!accepted) {
        this.emit('error', Object.assign(new Error('Host denied (verification failed)'), { level: 'handshake' }));
        this.emit('close');
        return;
      }
      this.host.authAttempts.push({ methods: config.authHandler, password: config.password, privateKey: config.privateKey });
      if (failure === 'auth') {
        this.emit('error', Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' }));
        this.emit('close');
        return;
      }
      this.ready = true;
      this.emit('ready');
    });
    return this;
  }

  exec(command: string, _opts: unknown, cb: (err: Error | undefined, ch: SshExecChannelLike) => void): this {
    if (!this.ready) throw new Error('fake: exec before ready');
    this.host.execCommands.push(command);
    const ch = new FakeChannel();
    const failure = this.host.opts.failure;
    setImmediate(() => {
      cb(undefined, ch);
      if (failure === 'exec-hang') return;
      if (failure === 'drop-during-exec') {
        this.emit('error', Object.assign(new Error('read ECONNRESET'), { level: 'client-socket' }));
        this.emit('close');
        return;
      }
      const { stdout, stderr } = this.host.answer(command);
      // Deliver in two chunks to exercise buffering across 'data' events.
      const half = Math.floor(stdout.length / 2);
      setImmediate(() => {
        ch.emit('data', Buffer.from(stdout.slice(0, half), 'utf8'));
        ch.emit('data', Buffer.from(stdout.slice(half), 'utf8'));
        ch.stderr.emit('data', Buffer.from(stderr, 'utf8'));
        ch.emit('exit', 0);
        ch.emit('close', 0);
      });
    });
    return this;
  }

  end(): this {
    this.host.clientsEnded++;
    return this;
  }

  destroy(): this {
    return this;
  }
}
