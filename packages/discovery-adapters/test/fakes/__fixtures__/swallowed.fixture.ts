/**
 * Fixture for no-real-hosts.guard.spec.ts — NOT part of the normal suite (does not match
 * `.spec.ts`). Run in a child Jest process; the first two tests are expected to FAIL because
 * the guards fail a test even when the code under test swallows the error.
 */
import { HyperVAdapter } from '../../../src/adapters/hyperv.adapter';
import { FakeHyperVHost, installFakeWinRmClients } from '../index';

describe('guard fixture', () => {
  afterEach(() => jest.restoreAllMocks());

  it('swallows a real connection attempt', async () => {
    // HyperVAdapter.health() catches every error and returns { reachable: false }.
    const health = await new HyperVAdapter().health('10.255.255.1', { username: 'u', password: 'p' });
    expect(health.reachable).toBe(false);
  });

  it('swallows a write sent to a source host', async () => {
    const host = new FakeHyperVHost({ hostname: 'hv-src' });
    const client = installFakeWinRmClients([host]).clients;
    try {
      const { WinRmClient } = await import('../../../src/winrm/winrm-client');
      await WinRmClient.fromCredentials({ hostAddress: 'hv-src', username: 'u', password: 'p' }).executePowerShell(
        'Stop-VM -Name web01 -Force',
      );
    } catch {
      /* swallowed on purpose */
    }
    expect(client).toHaveLength(1);
  });

  it('clean test', () => {
    expect(true).toBe(true);
  });
});
