/**
 * Self-test for the DNS part of the real-host guard (test/setup/no-real-hosts.ts, M2).
 * `.invalid` names (RFC 6761) never resolve, so even a broken guard could not reach anything.
 */
import { resolveAllowedTarget } from '../../src/target-policy';
import { DiscoveryConnectionError } from '../../src/errors';
import { fakePhysicalHost, fakeTargetResolver } from './index';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const dns = require('dns') as typeof import('dns');

interface GuardApi {
  takeBlockedConnections(): Array<{ host: string; port?: string | number; via: string }>;
}
const guard = (): GuardApi => (globalThis as unknown as { __noRealHosts: GuardApi }).__noRealHosts;

const NAME = 'srv-lnx01.pwt-test.invalid';
const BLOCKED = /\[no-real-hosts\] Blocked real DNS query for 'srv-lnx01\.pwt-test\.invalid'/;

describe('no-real-hosts guard: DNS (M2)', () => {
  afterEach(() => {
    // Every case below provokes the guard on purpose.
    guard().takeBlockedConnections();
  });

  it.each([
    ['lookup', () => dns.lookup(NAME, () => undefined)],
    ['resolve', () => dns.resolve(NAME, () => undefined)],
    ['resolve4', () => dns.resolve4(NAME, () => undefined)],
    ['resolve6', () => dns.resolve6(NAME, () => undefined)],
    ['resolveAny', () => dns.resolveAny(NAME, () => undefined)],
    ['resolveSrv', () => dns.resolveSrv(NAME, () => undefined)],
    ['Resolver#resolve4', () => new dns.Resolver().resolve4(NAME, () => undefined)],
  ])('dns.%s throws synchronously with a clear error', (fn, call) => {
    expect(call).toThrow(BLOCKED);
    const hits = guard().takeBlockedConnections();
    expect(hits).toEqual([expect.objectContaining({ host: NAME, via: expect.stringMatching(new RegExp(`${fn.replace('#', '.').replace('Resolver.', 'Resolver.')}$`)) })]);
  });

  it.each([
    ['lookup', () => dns.promises.lookup(NAME)],
    ['lookup (all)', () => dns.promises.lookup(NAME, { all: true, verbatim: true })],
    ['resolve', () => dns.promises.resolve(NAME)],
    ['resolve4', () => dns.promises.resolve4(NAME)],
    ['resolveTxt', () => dns.promises.resolveTxt(NAME)],
    ['Resolver#resolve6', () => new dns.promises.Resolver().resolve6(NAME)],
  ])('dns.promises.%s rejects with a clear error', async (_fn, call) => {
    await expect(call()).rejects.toThrow(BLOCKED);
    expect(guard().takeBlockedConnections()).toHaveLength(1);
  });

  it('require("dns/promises") is covered too', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const p = require('dns/promises') as typeof import('dns/promises');
    await expect(p.lookup(NAME)).rejects.toThrow(BLOCKED);
  });

  it('reverse lookups of non-loopback addresses are blocked', () => {
    expect(() => dns.reverse('10.255.255.1', () => undefined)).toThrow(/Blocked real DNS query for '10\.255\.255\.1'/);
    expect(() => dns.lookupService('10.255.255.1', 22, () => undefined)).toThrow(/Blocked real DNS query/);
  });

  it('loopback names and IP literals are still allowed (supertest, local Postgres/Redis)', async () => {
    await expect(dns.promises.lookup('localhost')).resolves.toBeDefined();
    await expect(dns.promises.lookup('10.255.255.1')).resolves.toEqual({ address: '10.255.255.1', family: 4 });
    await expect(dns.promises.lookup('::1')).resolves.toEqual({ address: '::1', family: 6 });
    expect(guard().takeBlockedConnections()).toEqual([]);
  });

  it('the failure is recorded even when the code under test swallows it', async () => {
    await dns.promises.lookup(NAME).catch(() => undefined);
    expect(guard().takeBlockedConnections().map((h) => h.via)).toEqual(['dns.promises.lookup']);
  });

  it('resolveAllowedTarget() without an injected resolver can no longer query real DNS', async () => {
    const err = await resolveAllowedTarget(NAME).catch((e) => e);
    expect(err).toBeInstanceOf(DiscoveryConnectionError);
    expect(String(err.cause?.message ?? err.message)).toMatch(/Blocked real DNS query|Name resolution failed/);
    expect(guard().takeBlockedConnections().map((h) => h.via)).toEqual(['dns.promises.lookup']);
  });

  it('with fakeTargetResolver nothing reaches DNS', async () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: NAME, addresses: ['10.0.1.21'] });
    await expect(resolveAllowedTarget(NAME, { resolver: fakeTargetResolver([host]) })).resolves.toEqual({ address: NAME, resolvedIps: ['10.0.1.21'] });
    expect(guard().takeBlockedConnections()).toEqual([]);
  });
});
