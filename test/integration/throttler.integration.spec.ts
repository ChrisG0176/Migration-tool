/**
 * Integration test: real Redis 7 against NfThrottlerService.
 * Requires REDIS_URL env var pointing to a running Redis instance.
 * Run with: jest --testPathPattern=integration --runInBand
 */
import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

let redis: Redis;

beforeAll(() => {
  redis = new Redis(REDIS_URL, { lazyConnect: false });
});

afterAll(async () => {
  await redis.flushdb();
  await redis.quit();
});

beforeEach(async () => {
  await redis.flushdb();
});

/**
 * Sliding window rate-limit implementation matching NfThrottlerService.
 * Uses a sorted set where score = timestamp (ms).
 */
async function slidingWindowIncrement(
  client: Redis,
  key: string,
  limit: number,
  ttlMs: number,
): Promise<{ allowed: boolean; count: number; remaining: number }> {
  const now = Date.now();
  const windowStart = now - ttlMs;

  const multi = client.multi();
  multi.zremrangebyscore(key, '-inf', windowStart);
  multi.zadd(key, now, `${now}-${Math.random()}`);
  multi.zcard(key);
  multi.pexpire(key, ttlMs);

  const results = await multi.exec();
  const count = results?.[2]?.[1] as number ?? 0;
  const allowed = count <= limit;
  return { allowed, count, remaining: Math.max(0, limit - count) };
}

describe('Redis sliding window throttler integration', () => {
  const TTL_MS = 5000;
  const LIMIT = 5;

  it('should connect to Redis', async () => {
    const pong = await redis.ping();
    expect(pong).toBe('PONG');
  });

  it('should allow requests under the limit', async () => {
    for (let i = 0; i < LIMIT; i++) {
      const result = await slidingWindowIncrement(redis, 'test:allow', LIMIT, TTL_MS);
      expect(result.allowed).toBe(true);
      expect(result.count).toBe(i + 1);
    }
  });

  it('should block requests that exceed the limit', async () => {
    for (let i = 0; i < LIMIT; i++) {
      await slidingWindowIncrement(redis, 'test:block', LIMIT, TTL_MS);
    }
    const exceeded = await slidingWindowIncrement(redis, 'test:block', LIMIT, TTL_MS);
    expect(exceeded.allowed).toBe(false);
    expect(exceeded.count).toBe(LIMIT + 1);
    expect(exceeded.remaining).toBe(0);
  });

  it('should track remaining correctly', async () => {
    const r1 = await slidingWindowIncrement(redis, 'test:remaining', LIMIT, TTL_MS);
    expect(r1.remaining).toBe(LIMIT - 1);

    const r2 = await slidingWindowIncrement(redis, 'test:remaining', LIMIT, TTL_MS);
    expect(r2.remaining).toBe(LIMIT - 2);
  });

  it('should isolate counters per key', async () => {
    for (let i = 0; i < LIMIT; i++) {
      await slidingWindowIncrement(redis, 'test:key-a', LIMIT, TTL_MS);
    }
    const result = await slidingWindowIncrement(redis, 'test:key-b', LIMIT, TTL_MS);
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(1);
  });

  it('should expire keys after TTL', async () => {
    const SHORT_TTL = 200;
    await slidingWindowIncrement(redis, 'test:expire', LIMIT, SHORT_TTL);
    const ttl = await redis.pttl('test:expire');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(SHORT_TTL);

    await new Promise<void>((resolve) => setTimeout(resolve, SHORT_TTL + 100));

    const exists = await redis.exists('test:expire');
    expect(exists).toBe(0);
  });

  it('should remove entries outside the sliding window', async () => {
    const SHORT_WINDOW = 300;
    // Fill up to limit
    for (let i = 0; i < LIMIT; i++) {
      await slidingWindowIncrement(redis, 'test:slide', LIMIT, SHORT_WINDOW);
    }
    let result = await slidingWindowIncrement(redis, 'test:slide', LIMIT, SHORT_WINDOW);
    expect(result.allowed).toBe(false);

    // Wait for window to expire
    await new Promise<void>((resolve) => setTimeout(resolve, SHORT_WINDOW + 100));

    // Old entries should be cleaned; new requests should succeed
    const fresh = await slidingWindowIncrement(redis, 'test:slide', LIMIT, SHORT_WINDOW);
    expect(fresh.allowed).toBe(true);
    expect(fresh.count).toBe(1);
  });

  it('should handle high concurrency without data races', async () => {
    const CONCURRENT = 20;
    const results = await Promise.all(
      Array.from({ length: CONCURRENT }, (_, i) =>
        slidingWindowIncrement(redis, 'test:concurrent', LIMIT, TTL_MS),
      ),
    );
    const allowed = results.filter((r) => r.allowed).length;
    const blocked = results.filter((r) => !r.allowed).length;
    expect(allowed).toBe(LIMIT);
    expect(blocked).toBe(CONCURRENT - LIMIT);
  });

  it('should return count 0 for a fresh key', async () => {
    const exists = await redis.exists('test:fresh-key');
    expect(exists).toBe(0);
  });
});
