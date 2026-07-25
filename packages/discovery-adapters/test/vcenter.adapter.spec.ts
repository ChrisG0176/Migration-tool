import fetch from 'node-fetch';
import { VcenterAdapter } from '../src/adapters/vcenter.adapter';
import { DiscoveryAuthError, DiscoveryConnectionError, DiscoveryTimeoutError } from '../src/errors';

jest.mock('node-fetch', () => jest.fn());

const mockedFetch = fetch as unknown as jest.Mock;

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

describe('VcenterAdapter', () => {
  const credentials = { host: 'vcenter.example.com', username: 'admin', password: 'secret' };

  beforeEach(() => {
    mockedFetch.mockReset();
  });

  it('creates a session then lists VMs', async () => {
    mockedFetch
      .mockResolvedValueOnce(res('token-abc'))
      .mockResolvedValueOnce(
        res([{ vm: 'vm-1', name: 'web-01', power_state: 'POWERED_ON', num_cpu: 2, memory_size_MiB: 4096 }]),
      );

    const adapter = new VcenterAdapter(credentials);
    const vms = await adapter.discoverVms();

    expect(vms).toHaveLength(1);
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    const [sessionUrl, sessionInit] = mockedFetch.mock.calls[0];
    expect(sessionUrl).toBe('https://vcenter.example.com:443/api/session');
    expect(sessionInit.agent).toBeDefined();
    expect(sessionInit.signal).toBeDefined();
  });

  it('throws DiscoveryAuthError on 401 without retrying', async () => {
    mockedFetch.mockResolvedValue(res(null, false, 401));

    const adapter = new VcenterAdapter(credentials);
    await expect(adapter.discoverVms()).rejects.toThrow(DiscoveryAuthError);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('retries a 500 on session creation and eventually succeeds', async () => {
    mockedFetch
      .mockResolvedValueOnce(res(null, false, 500))
      .mockResolvedValueOnce(res('token-abc'))
      .mockResolvedValueOnce(res([]));

    const adapter = new VcenterAdapter(credentials);
    const vms = await adapter.discoverVms();

    expect(vms).toEqual([]);
    expect(mockedFetch).toHaveBeenCalledTimes(3);
  }, 10000);

  it('wraps a persistent connection failure in DiscoveryConnectionError after exhausting retries', async () => {
    mockedFetch.mockRejectedValue(new Error('ECONNREFUSED'));

    const adapter = new VcenterAdapter(credentials);
    await expect(adapter.discoverVms()).rejects.toThrow(DiscoveryConnectionError);
    expect(mockedFetch).toHaveBeenCalledTimes(4); // 1 initial + 3 retries
  }, 15000);

  it('surfaces a DiscoveryTimeoutError once the configured timeout elapses', async () => {
    mockedFetch.mockImplementation((_url: string, init: { signal: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    const adapter = new VcenterAdapter({ ...credentials, timeout: 20 });
    await expect(adapter.discoverVms()).rejects.toThrow(DiscoveryTimeoutError);
  }, 15000);
});
