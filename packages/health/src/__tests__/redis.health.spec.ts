import { ConfigService } from '@nestjs/config';
import { HealthCheckError } from '@nestjs/terminus';
import { RedisHealthIndicator } from '../redis.health';

const connect = jest.fn();
const ping = jest.fn();
const disconnect = jest.fn();

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => ({
    connect,
    ping,
    disconnect,
  }));
});

describe('RedisHealthIndicator', () => {
  let indicator: RedisHealthIndicator;
  let config: ConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
    config = { get: jest.fn().mockReturnValue('redis://localhost:6379/0') } as unknown as ConfigService;
    indicator = new RedisHealthIndicator(config);
  });

  it('reports up when PING resolves to PONG', async () => {
    connect.mockResolvedValue(undefined);
    ping.mockResolvedValue('PONG');

    const result = await indicator.check('redis');

    expect(result.redis.status).toBe('up');
    expect(disconnect).toHaveBeenCalled();
  });

  it('throws HealthCheckError when PING returns an unexpected reply', async () => {
    connect.mockResolvedValue(undefined);
    ping.mockResolvedValue('WEIRD');

    await expect(indicator.check('redis')).rejects.toThrow(HealthCheckError);
    expect(disconnect).toHaveBeenCalled();
  });

  it('throws HealthCheckError when the connection fails', async () => {
    connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(indicator.check('redis')).rejects.toMatchObject({
      causes: { redis: { status: 'down', errorType: 'Error' } },
    });
    await expect(indicator.check('redis')).rejects.not.toMatchObject({
      causes: { redis: { message: 'ECONNREFUSED' } },
    });
    expect(disconnect).toHaveBeenCalled();
  });

  it('falls back to the default local URL when PWT_MS_REDIS_URL is not configured', async () => {
    (config.get as jest.Mock).mockReturnValue(undefined);
    connect.mockResolvedValue(undefined);
    ping.mockResolvedValue('PONG');

    const result = await indicator.check('redis');

    expect(result.redis.status).toBe('up');
  });

  it('falls back to a generic message when a non-Error value is thrown', async () => {
    connect.mockRejectedValue('ECONNREFUSED (plain string, not an Error instance)');

    await expect(indicator.check('redis')).rejects.toThrow(HealthCheckError);
  });
});
