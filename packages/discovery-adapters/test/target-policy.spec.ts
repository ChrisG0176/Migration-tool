import { checkTargetAddress, classifyTargetIp, resolveAllowedTarget } from '../src/target-policy';
import { DiscoveryConnectionError } from '../src/errors';

describe('inventory target policy', () => {
  it.each(['10.0.1.5', '172.16.4.1', '192.168.10.20', '203.0.113.7', 'fd00::1', '2001:db8::5', '::ffff:10.1.2.3'])(
    'allows %s', (ip) => expect(classifyTargetIp(ip).ok).toBe(true));

  it.each(['127.0.0.1', '127.8.8.8', '0.0.0.0', '169.254.169.254', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254'])(
    'refuses %s', (ip) => expect(classifyTargetIp(ip).ok).toBe(false));

  it('allows loopback only when explicitly enabled', () => {
    expect(classifyTargetIp('127.0.0.1', { allowLoopback: true }).ok).toBe(true);
    expect(checkTargetAddress('localhost', { allowLoopback: true }).ok).toBe(true);
    expect(classifyTargetIp('169.254.169.254', { allowLoopback: true }).ok).toBe(false);
  });

  it('checks address syntax', () => {
    expect(checkTargetAddress('srv-01.lab.test').ok).toBe(true);
    expect(checkTargetAddress('[fd00::2]').ok).toBe(true);
    for (const bad of ['', ' ', 'localhost', 'a.localhost', 'http://x', 'x y', '-bad.test', 'a'.repeat(256)]) {
      expect(checkTargetAddress(bad).ok).toBe(false);
    }
  });

  it('refuses a name that resolves to a forbidden address (any of them)', async () => {
    const resolver = async () => ['10.0.0.4', '127.0.0.1'];
    await expect(resolveAllowedTarget('evil.lab.test', { resolver })).rejects.toBeInstanceOf(DiscoveryConnectionError);
  });

  it('returns resolved addresses for an allowed name and never resolves IP literals', async () => {
    const resolver = jest.fn(async () => ['10.0.0.4']);
    await expect(resolveAllowedTarget('srv.lab.test', { resolver })).resolves.toEqual({ address: 'srv.lab.test', resolvedIps: ['10.0.0.4'] });
    await expect(resolveAllowedTarget('10.0.0.9', { resolver })).resolves.toEqual({ address: '10.0.0.9', resolvedIps: ['10.0.0.9'] });
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('maps resolver failure and empty answers to a connection error', async () => {
    await expect(resolveAllowedTarget('x.lab.test', { resolver: async () => { throw new Error('ENOTFOUND'); } }))
      .rejects.toMatchObject({ errorType: 'connection' });
    await expect(resolveAllowedTarget('x.lab.test', { resolver: async () => [] })).rejects.toMatchObject({ errorType: 'connection' });
  });
});
