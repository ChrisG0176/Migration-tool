import { TcpHealthProbe } from '../src/validation/probes/tcp-health.probe';

const validation = (probeConfig?: Record<string, unknown>) => ({
  validationType: 'tcp-health',
  description: 'Target TCP endpoint',
  ...(probeConfig ? { probeConfig } : {}),
});

describe('TcpHealthProbe', () => {
  it('passes after an allowlisted socket connects', async () => {
    const socket = { once: jest.fn(), destroy: jest.fn() };
    const connect = jest.fn().mockImplementation((_options, callback) => { callback(); return socket; });
    const probe = new TcpHealthProbe(connect as never, ['target.example.test:443']);

    await expect(probe.run(validation({ host: 'target.example.test', port: 443 }) as never)).resolves.toMatchObject({
      status: 'passed',
      evidence: { probe: 'tcp-health', host: 'target.example.test', port: 443 },
    });
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ host: 'target.example.test', port: 443, timeout: 5000 }), expect.any(Function));
  });

  it('does not contact a target that is not allowlisted', async () => {
    const connect = jest.fn();
    const probe = new TcpHealthProbe(connect as never, ['approved.example.test:443']);

    await expect(probe.run(validation({ host: 'other.example.test', port: 443 }) as never)).resolves.toMatchObject({
      status: 'skipped',
      evidence: { reason: 'tcp-probe-target-not-allowlisted' },
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it('fails closed when TCP configuration is missing', async () => {
    const probe = new TcpHealthProbe(jest.fn() as never, ['target.example.test:443']);
    await expect(probe.run(validation({ host: 'target.example.test' }) as never)).resolves.toMatchObject({
      status: 'skipped',
      evidence: { reason: 'tcp-probe-config-missing' },
    });
  });
});
