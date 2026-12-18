import { HttpHealthProbe } from '../src/validation/probes/http-health.probe';

const validation = (probeConfig?: Record<string, unknown>) => ({
  validationType: 'http-health',
  description: 'Target health endpoint',
  ...(probeConfig ? { probeConfig } : {}),
});

describe('HttpHealthProbe', () => {
  it('passes with evidence when the allowlisted endpoint returns the expected status', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 204 });
    const probe = new HttpHealthProbe(fetchImpl as never, ['target.example.test']);

    await expect(probe.run(validation({ url: 'https://target.example.test/health', expectedStatus: 204 }) as never)).resolves.toMatchObject({
      status: 'passed',
      evidence: { probe: 'http-health', host: 'target.example.test', status: 204, expectedStatus: 204 },
    });
    expect(fetchImpl).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'target.example.test' }), expect.objectContaining({ method: 'GET', redirect: 'error' }));
  });

  it('fails closed when the endpoint is not explicitly allowlisted', async () => {
    const fetchImpl = jest.fn();
    const probe = new HttpHealthProbe(fetchImpl as never, ['approved.example.test']);

    await expect(probe.run(validation({ url: 'https://other.example.test/health' }) as never)).resolves.toMatchObject({
      status: 'skipped',
      evidence: { reason: 'http-probe-host-not-allowlisted' },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects non-HTTPS targets before contacting them', async () => {
    const fetchImpl = jest.fn();
    const probe = new HttpHealthProbe(fetchImpl as never, ['target.example.test']);

    await expect(probe.run(validation({ url: 'http://target.example.test/health' }) as never)).resolves.toMatchObject({
      status: 'skipped',
      evidence: { reason: 'http-probe-https-required' },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not expose the path or query in persisted evidence', async () => {
    const probe = new HttpHealthProbe(jest.fn().mockResolvedValue({ status: 200 }) as never, ['target.example.test']);
    const result = await probe.run(validation({ url: 'https://target.example.test/secret?token=redacted' }) as never);
    expect(JSON.stringify(result.evidence)).not.toContain('secret');
    expect(JSON.stringify(result.evidence)).not.toContain('token');
  });
});
