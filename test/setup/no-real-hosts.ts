/**
 * ProWinTech Migration Suite — real-host guard for unit tests (ADR-009 §5, backlog M0-08).
 *
 * Loaded through Jest `setupFilesAfterEnv`. While it is active, any outbound TCP/TLS
 * connection (and any http/https request) to an address that is not loopback throws
 * `RealHostConnectionBlockedError`. This covers WinRM (http/https on 5985/5986), SSH
 * (ssh2 opens a net.Socket), node-fetch/undici, axios and raw sockets, because all of
 * them end in `net.Socket.prototype.connect`.
 *
 * DNS: `dns.lookup`, `dns.resolve*`, `dns.reverse`, `dns.lookupService`, their `dns.promises`
 * equivalents and `Resolver` methods throw `RealDnsQueryBlockedError` (promises reject) for any
 * name that is not loopback (IP literals are fine for `lookup`). M2: `resolveAllowedTarget()` would
 * otherwise silently query real DNS when a test forgets to inject a resolver.
 *
 * Loopback (127.0.0.0/8, ::1, ::ffff:127.x, `localhost`, `*.localhost`) and IPC/unix
 * socket paths stay allowed, so supertest-style tests against an in-process server work.
 *
 * Code under test frequently swallows transport errors (for example an adapter that turns
 * every failure into `{ success: false }`). Every blocked attempt is therefore also recorded,
 * and an `afterEach` hook fails the test that made it, even if the error was caught.
 *
 * There is deliberately no opt-out switch. Tests that need a host use the fakes in
 * `packages/discovery-adapters/test/fakes` (FakeWinRmClient / FakeHyperVHost / FakeSshHost).
 * A test that wants to prove the guard itself works calls `takeBlockedConnections()` via the
 * global API below to consume the recorded attempts.
 */
// Plain require (not `import * as`) so we patch the real module objects, not an
// esModuleInterop namespace copy whose properties are read-only getters.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const net = require('net') as typeof import('net');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const http = require('http') as typeof import('http');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const https = require('https') as typeof import('https');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const dns = require('dns') as typeof import('dns');

export class RealHostConnectionBlockedError extends Error {
  readonly code = 'E_REAL_HOST_BLOCKED';
  constructor(
    public readonly host: string,
    public readonly port: string | number | undefined,
    public readonly via: string,
  ) {
    super(
      `[no-real-hosts] Blocked outbound connection to ${host}${port !== undefined ? ':' + port : ''} (${via}). ` +
        'Unit tests must not reach real infrastructure (ADR-009). Use FakeWinRmClient/FakeHyperVHost or ' +
        'FakeSshHost from packages/discovery-adapters/test/fakes instead.',
    );
    this.name = 'RealHostConnectionBlockedError';
  }
}

/**
 * Thrown (or returned as a rejected promise) when a test makes a real DNS query. A lookup leaks
 * the name to the network resolver and makes results depend on the CI network, so it is treated
 * like an outbound connection. Inject a resolver instead (e.g. `fakeTargetResolver(hosts)` for
 * `resolveAllowedTarget()`).
 */
export class RealDnsQueryBlockedError extends Error {
  readonly code = 'E_REAL_DNS_BLOCKED';
  constructor(
    public readonly host: string,
    public readonly via: string,
  ) {
    super(
      `[no-real-hosts] Blocked real DNS query for '${host}' (${via}). Unit tests must not use real DNS (ADR-009). ` +
        'Inject a resolver instead, e.g. fakeTargetResolver(hosts) from packages/discovery-adapters/test/fakes ' +
        'for resolveAllowedTarget(). Loopback names and IP literals are allowed.',
    );
    this.name = 'RealDnsQueryBlockedError';
  }
}

export interface BlockedConnection {
  host: string;
  port: string | number | undefined;
  via: string;
  testName?: string;
}

/**
 * Core modules (net/http/https) are shared by every test file in a Jest worker, while each
 * test file gets its own global object. The patch is therefore installed once per worker and
 * keeps its state on the `net` module; each test file re-registers its own `testName` lookup.
 */
interface GuardState {
  patched: boolean;
  blocked: BlockedConnection[];
  testName: () => string | undefined;
}

const STATE_KEY = Symbol.for('pwt-ms.no-real-hosts');

export interface NoRealHostsApi {
  /** Returns and clears the attempts recorded since the last call (used by guard self-tests). */
  takeBlockedConnections(): BlockedConnection[];
  isLoopback(host: string | undefined | null): boolean;
}

export function isLoopbackHost(host: string | undefined | null): boolean {
  // net.connect without a host defaults to localhost.
  if (host === undefined || host === null || host === '') return true;
  let h = String(host).trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  if (h.startsWith('::ffff:')) h = h.slice('::ffff:'.length);
  if (net.isIPv4(h)) return h.split('.')[0] === '127';
  return false;
}

function getState(): GuardState {
  const holder = net as unknown as Record<symbol, GuardState | undefined>;
  let state = holder[STATE_KEY];
  if (!state) {
    state = { patched: false, blocked: [], testName: () => undefined };
    holder[STATE_KEY] = state;
  }
  return state;
}

function block(host: string, port: string | number | undefined, via: string, kind: 'connection' | 'dns' = 'connection'): never {
  const state = getState();
  let testName: string | undefined;
  try {
    testName = state.testName();
  } catch {
    testName = undefined;
  }
  state.blocked.push({ host, port, via, testName });
  throw kind === 'dns' ? new RealDnsQueryBlockedError(host, via) : new RealHostConnectionBlockedError(host, port, via);
}

/** Extracts host/port/path from the overloaded net.Socket#connect arguments. */
function connectTarget(args: unknown[]): { host?: string; port?: string | number; path?: string } {
  const first = args[0];
  if (Array.isArray(first)) return connectTarget(first); // internal normalized-args form
  if (first !== null && typeof first === 'object') {
    const o = first as { host?: string; port?: string | number; path?: string };
    return { host: o.host, port: o.port, path: o.path };
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { path: first }; // IPC path
  return { port: first as number | string, host: typeof args[1] === 'string' ? (args[1] as string) : undefined };
}

function requestTarget(args: unknown[]): { host?: string; port?: string | number } {
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    const u = new URL(String(first));
    return { host: u.hostname, port: u.port || undefined };
  }
  if (first && typeof first === 'object') {
    const o = first as { hostname?: string; host?: string; port?: string | number; socketPath?: string };
    if (o.socketPath) return { host: 'localhost' };
    const host = o.hostname ?? (o.host ? o.host.replace(/:\d+$/, '') : undefined);
    return { host, port: o.port };
  }
  return {};
}

/** DNS functions that send a query (or getaddrinfo) for a name. */
const DNS_QUERY_FNS = [
  'lookup', 'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname',
  'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse',
] as const;

/**
 * A name lookup is allowed only when it cannot leave the machine: loopback names/addresses
 * (`localhost`, `*.localhost`, 127.x, ::1) and IP literals (getaddrinfo answers those locally).
 * `reverse` / `lookupService` take an address and query DNS for it, so only loopback is allowed.
 */
function dnsQueryAllowed(fn: string, name: unknown): boolean {
  if (typeof name !== 'string') return true; // let dns throw its own argument error
  if (isLoopbackHost(name)) return true;
  if (fn === 'reverse' || fn === 'lookupService') return false;
  return fn === 'lookup' && net.isIP(name.replace(/^\[|\]$/g, '')) !== 0;
}

function patchDns(): void {
  const targets: Array<[string, Record<string, unknown>]> = [
    ['dns', dns as unknown as Record<string, unknown>],
    ['dns.promises', dns.promises as unknown as Record<string, unknown>],
    ['dns.Resolver', dns.Resolver.prototype as unknown as Record<string, unknown>],
    ['dns.promises.Resolver', dns.promises.Resolver.prototype as unknown as Record<string, unknown>],
  ];
  for (const [label, mod] of targets) {
    for (const fn of DNS_QUERY_FNS) {
      const orig = mod[fn];
      if (typeof orig !== 'function') continue;
      const patched = function patchedDnsQuery(this: unknown, ...args: unknown[]) {
        if (!dnsQueryAllowed(fn, args[0])) {
          const via = `${label}.${fn}`;
          if (label.startsWith('dns.promises')) {
            try {
              block(String(args[0]), undefined, via, 'dns');
            } catch (e) {
              return Promise.reject(e);
            }
          }
          block(String(args[0]), undefined, via, 'dns');
        }
        return (orig as (...a: unknown[]) => unknown).apply(this, args);
      };
      try {
        mod[fn] = patched;
      } catch {
        Object.defineProperty(mod, fn, { value: patched, configurable: true, writable: true });
      }
    }
  }
}

function patchCoreModules(state: GuardState): void {
  if (state.patched) return;
  state.patched = true;
  patchDns();

  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function patchedConnect(this: import('net').Socket, ...args: unknown[]) {
    const t = connectTarget(args);
    if (!t.path && !isLoopbackHost(t.host)) block(String(t.host), t.port, 'net.Socket.connect');
    return (origConnect as (...a: unknown[]) => import('net').Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;

  for (const [modName, mod] of [['http', http], ['https', https]] as const) {
    for (const fn of ['request', 'get'] as const) {
      const orig = mod[fn] as (...a: unknown[]) => import('http').ClientRequest;
      (mod as unknown as Record<string, unknown>)[fn] = function patchedRequest(...args: unknown[]) {
        const t = requestTarget(args);
        if (t.host !== undefined && !isLoopbackHost(t.host)) block(t.host, t.port, `${modName}.${fn}`);
        return orig.apply(mod, args);
      };
    }
  }
}

function install(): void {
  const state = getState();
  patchCoreModules(state);
  state.blocked.length = 0;

  const testGlobal = globalThis as unknown as {
    expect?: { getState?: () => { currentTestName?: string } };
    afterEach?: (fn: () => void) => void;
    __noRealHosts?: NoRealHostsApi;
  };
  state.testName = () => testGlobal.expect?.getState?.().currentTestName;

  testGlobal.__noRealHosts = {
    takeBlockedConnections: () => state.blocked.splice(0, state.blocked.length),
    isLoopback: isLoopbackHost,
  };

  if (typeof testGlobal.afterEach === 'function') {
    testGlobal.afterEach(() => {
      const hits = state.blocked.splice(0, state.blocked.length);
      if (hits.length > 0) {
        const list = hits.map((h) => `${h.host}:${h.port ?? '?'} via ${h.via}`).join(', ');
        throw new Error(
          `[no-real-hosts] This test attempted ${hits.length} real outbound connection(s) or DNS query(ies): ${list}. ` +
            'The error may have been swallowed by the code under test; the test is failed anyway (ADR-009).',
        );
      }
    });
  }
}

install();
