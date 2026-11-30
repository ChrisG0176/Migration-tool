// M2-05: scheduled physical re-sync (PWT_MS_PHYSICAL_RESYNC_CRON) as a repeatable Bull job.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({}));

import { PhysicalResyncScheduler, PHYSICAL_RESYNC_REPEAT_JOB_ID } from '../src/standalone-inventory/physical-resync.scheduler';

function makeQueue(repeatables: { name: string; cron: string | null; key: string }[] = []) {
  return {
    getRepeatableJobs: jest.fn(async () => repeatables),
    removeRepeatableByKey: jest.fn(async () => undefined),
    add: jest.fn(async () => ({ id: 'x' })),
  };
}

describe('PhysicalResyncScheduler (M2-05)', () => {
  it('unset (default) → off; a previously registered repeatable job is removed', async () => {
    const q = makeQueue([{ name: 'resync-all', cron: '0 */6 * * *', key: 'k1' }, { name: 'other', cron: '* * * * *', key: 'k2' }]);
    await expect(new PhysicalResyncScheduler(q as never).configure({})).resolves.toBeNull();
    expect(q.removeRepeatableByKey).toHaveBeenCalledWith('k1');
    expect(q.removeRepeatableByKey).toHaveBeenCalledTimes(1);
    expect(q.add).not.toHaveBeenCalled();
    await expect(new PhysicalResyncScheduler(makeQueue() as never).configure({ PWT_MS_PHYSICAL_RESYNC_CRON: '  ' })).resolves.toBeNull();
    // The Hyper-V variable does not switch on the physical schedule.
    await expect(new PhysicalResyncScheduler(makeQueue() as never).configure({ PWT_MS_HYPERV_RESYNC_CRON: '0 2 * * *' })).resolves.toBeNull();
  });

  it('set → registers one repeatable resync-all job with that cron (one attempt, bounded retention)', async () => {
    const q = makeQueue();
    await expect(new PhysicalResyncScheduler(q as never).configure({ PWT_MS_PHYSICAL_RESYNC_CRON: '0 3 * * *' })).resolves.toBe('0 3 * * *');
    expect(q.add).toHaveBeenCalledWith('resync-all', {}, expect.objectContaining({
      repeat: { cron: '0 3 * * *' }, jobId: PHYSICAL_RESYNC_REPEAT_JOB_ID, attempts: 1,
      removeOnComplete: expect.any(Object), removeOnFail: expect.any(Object),
    }));
  });

  it('same cron already registered → no duplicate; changed cron → old one removed, new one added', async () => {
    const same = makeQueue([{ name: 'resync-all', cron: '0 3 * * *', key: 'k1' }]);
    await new PhysicalResyncScheduler(same as never).configure({ PWT_MS_PHYSICAL_RESYNC_CRON: '0 3 * * *' });
    expect(same.add).not.toHaveBeenCalled();
    expect(same.removeRepeatableByKey).not.toHaveBeenCalled();
    const changed = makeQueue([{ name: 'resync-all', cron: '0 3 * * *', key: 'k1' }]);
    await new PhysicalResyncScheduler(changed as never).configure({ PWT_MS_PHYSICAL_RESYNC_CRON: '0 4 * * *' });
    expect(changed.removeRepeatableByKey).toHaveBeenCalledWith('k1');
    expect(changed.add).toHaveBeenCalledTimes(1);
  });

  it('onApplicationBootstrap never blocks or throws when Redis is unavailable', async () => {
    const q = makeQueue();
    q.getRepeatableJobs.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const s = new PhysicalResyncScheduler(q as never);
    expect(() => s.onApplicationBootstrap()).not.toThrow();
    await new Promise((r) => setImmediate(r));
    expect(q.add).not.toHaveBeenCalled();
  });
});
