import { LinuxInventoryAdapter, LinuxInventoryAdapterOptions } from '../../../../src/adapters/linux-inventory.adapter';
import { FakeLinuxHost, FakeLinuxHostOptions, LinuxHostFixture } from './fake-linux-client';

export const TEST_PASSWORD = 'Synthetic-Pw-7f3e';

/** Adapter wired to a fake host. Address is an IP literal, so no resolver is involved unless a test passes one. */
export function makeAdapter(
  fixture: LinuxHostFixture,
  opts: Partial<LinuxInventoryAdapterOptions> = {},
  hostOpts: FakeLinuxHostOptions = {},
): { host: FakeLinuxHost; adapter: LinuxInventoryAdapter } {
  const host = new FakeLinuxHost(fixture, hostOpts);
  const adapter = new LinuxInventoryAdapter({
    host: '10.20.30.40',
    credentials: { username: fixture.user, password: TEST_PASSWORD },
    expectedHostKeyFingerprint: null,
    useSudo: true,
    clientFactory: host.factory,
    // Always injected: the default resolver would do real DNS (Lead Architect decision, M2).
    resolver: async () => ['10.20.30.40'],
    ...opts,
  });
  return { host, adapter };
}
