import { ConfigService } from '@nestjs/config';
import { RedisThrottlerStorage } from './redis-throttler.storage';

const pipelineExec = jest.fn();
const pipeline = jest.fn(() => ({
  zremrangebyscore: jest.fn().mockReturnThis(),
  zadd: jest.fn().mockReturnThis(),
  zcard: jest.fn().mockReturnThis(),
  pexpire: jest.fn().mockReturnThis(),
  exec: pipelineExec,
}));
const get = jest.fn();
const set = jest.fn();
const quit = jest.fn();
const on = jest.fn();

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => ({
    pipeline,
    get,
    set,
    quit,
    on,
  }));
});

describe('RedisThrottlerStorage', () => {
  let storage: RedisThrottlerStorage;

  beforeEach(() => {
    jest.clearAllMocks();
    const config = { get: jest.fn().mockReturnValue('redis://localhost:6379/0') } as unknown as ConfigService;
    storage = new RedisThrottlerStorage(config);
    storage.onModuleInit();
  });

  it('returns totalHits and isBlocked from the pipeline result', async () => {
    pipelineExec.mockResolvedValue([
      [null, 0],
      [null, 1],
      [null, 3],
      [null, 1],
    ]);

    const result = await storage.increment('client-1', 60000, 5, 0, 'global');

    expect(result.totalHits).toBe(3);
    expect(result.isBlocked).toBe(false);
  });

  it('marks the key as blocked once the count exceeds the limit', async () => {
    pipelineExec.mockResolvedValue([
      [null, 0],
      [null, 1],
      [null, 10],
      [null, 1],
    ]);
    get.mockResolvedValue(null);

    const result = await storage.increment('client-1', 60000, 5, 300, 'global');

    expect(result.isBlocked).toBe(true);
    expect(result.timeToBlockExpire).toBe(300);
    expect(set).toHaveBeenCalledWith(expect.stringContaining('throttle:block:'), '1', 'PX', 300000);
  });

  it('fails open (does not throw, does not block) when the Redis pipeline rejects', async () => {
    pipelineExec.mockRejectedValue(new Error('Connection is closed.'));

    const result = await storage.increment('client-1', 60000, 5, 0, 'global');

    expect(result.isBlocked).toBe(false);
    expect(result.totalHits).toBe(0);
  });

  it('fails open when the underlying client throws synchronously', async () => {
    pipeline.mockImplementationOnce(() => {
      throw new Error('Stream isn\'t writeable');
    });

    const result = await storage.increment('client-1', 60000, 5, 0, 'global');

    expect(result.isBlocked).toBe(false);
  });
});
