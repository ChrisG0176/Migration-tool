import { HealthCheckError } from '@nestjs/terminus';
import { QueueHealthRegistry } from '../queue.health';

describe('QueueHealthRegistry', () => {
  it('reports Bull job counts for every registered queue', async () => {
    const registry = new QueueHealthRegistry();
    registry.register('migration', async () => ({ waiting: 2, active: 1, failed: 0 }));

    await expect(registry.check()).resolves.toMatchObject({
      queues: { status: 'up', queues: { migration: { waiting: 2, active: 1, failed: 0 } } },
    });
  });

  it('fails with bounded evidence when a queue reader errors', async () => {
    const registry = new QueueHealthRegistry();
    registry.register('migration', async () => { throw new Error('redis unavailable'); });

    await expect(registry.check()).rejects.toBeInstanceOf(HealthCheckError);
    await expect(registry.check()).rejects.toMatchObject({
      causes: { queues: { status: 'down', errorType: 'Error' } },
    });
    await expect(registry.check()).rejects.not.toMatchObject({
      causes: { queues: { error: 'redis unavailable' } },
    });
  });

  it('rejects empty names and tracks whether readers exist', () => {
    const registry = new QueueHealthRegistry();
    expect(registry.hasReaders()).toBe(false);
    expect(() => registry.register('  ', async () => ({}))).toThrow('must not be empty');
    registry.register('migration', async () => ({}));
    expect(registry.hasReaders()).toBe(true);
  });
});
