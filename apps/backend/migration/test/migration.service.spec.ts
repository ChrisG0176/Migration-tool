// ProWinTech Migration Suite — migration service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { MigrationService } from '../src/migration/migration.service';
import { WaveEntity } from '../src/migration/entities/wave.entity';
import { WaveAssetEntity } from '../src/migration/entities/wave-asset.entity';
import { ChecklistItemEntity } from '../src/migration/entities/checklist-item.entity';
import { IdempotencyKeyEntity } from '../src/migration/entities/idempotency-key.entity';
import { MigrationProgressEntity } from '../src/migration/entities/migration-progress.entity';
import { MigrationLockEntity } from '../src/migration/entities/migration-lock.entity';

const makeTxManager = () => ({
  findOne: jest.fn(),
  save: jest.fn(),
});

const makeWaveRepo = () => {
  const tx = makeTxManager();
  return {
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    manager: {
      transaction: jest.fn(async (cb: (manager: typeof tx) => Promise<unknown>) => cb(tx)),
    },
    __tx: tx,
  };
};

const makeAssetRepo = () => ({ find: jest.fn() });
const makeChecklistRepo = () => ({
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
});
const makeIdempotencyRepo = () => ({ findOne: jest.fn(), save: jest.fn() });
const makeProgressRepo = () => ({ findOne: jest.fn(), save: jest.fn() });
const makeLockRepo = () => ({
  findOne: jest.fn(),
  save: jest.fn(),
  delete: jest.fn(),
});

const makeWave = (overrides: Partial<WaveEntity> = {}): WaveEntity =>
  ({
    id: 'wave-1',
    projectId: 'proj-1',
    waveNumber: 1,
    name: 'Wave 1',
    status: 'planned',
    rollbackSteps: ['Step A', 'Step B'],
    ...overrides,
  } as unknown as WaveEntity);

describe('MigrationService', () => {
  let service: MigrationService;
  let waveRepo: ReturnType<typeof makeWaveRepo>;
  let assetRepo: ReturnType<typeof makeAssetRepo>;
  let checklistRepo: ReturnType<typeof makeChecklistRepo>;
  let lockRepo: ReturnType<typeof makeLockRepo>;

  beforeEach(async () => {
    waveRepo = makeWaveRepo();
    assetRepo = makeAssetRepo();
    checklistRepo = makeChecklistRepo();
    lockRepo = makeLockRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MigrationService,
        { provide: getRepositoryToken(WaveEntity), useValue: waveRepo },
        { provide: getRepositoryToken(WaveAssetEntity), useValue: assetRepo },
        { provide: getRepositoryToken(ChecklistItemEntity), useValue: checklistRepo },
        { provide: getRepositoryToken(IdempotencyKeyEntity), useValue: makeIdempotencyRepo() },
        { provide: getRepositoryToken(MigrationProgressEntity), useValue: makeProgressRepo() },
        { provide: getRepositoryToken(MigrationLockEntity), useValue: lockRepo },
      ],
    }).compile();
    service = module.get<MigrationService>(MigrationService);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('createWave()', () => {
    it('should save a wave with status planned', async () => {
      const dto = { projectId: 'proj-1', waveNumber: 1, name: 'Wave 1' };
      waveRepo.__tx.findOne.mockResolvedValue(null);
      waveRepo.__tx.save.mockResolvedValue({ ...dto, id: 'wave-1', status: 'planned', rollbackSteps: [] });
      const result = await service.createWave(dto as any);
      expect(waveRepo.__tx.save).toHaveBeenCalledWith(WaveEntity, expect.objectContaining({ status: 'planned', rollbackSteps: [] }));
      expect(result.id).toBe('wave-1');
    });
  });

  describe('listWaves()', () => {
    it('should return waves ordered by waveNumber ASC', async () => {
      waveRepo.find.mockResolvedValue([makeWave({ waveNumber: 1 }), makeWave({ id: 'wave-2', waveNumber: 2 })]);
      const result = await service.listWaves('proj-1');
      expect(waveRepo.find).toHaveBeenCalledWith({ where: { projectId: 'proj-1' }, order: { waveNumber: 'ASC' } });
      expect(result).toHaveLength(2);
    });
  });

  describe('getWave()', () => {
    it('should return wave when found', async () => {
      waveRepo.findOne.mockResolvedValue(makeWave());
      const result = await service.getWave('wave-1');
      expect(result.id).toBe('wave-1');
    });

    it('should throw NotFoundException when wave not found', async () => {
      waveRepo.findOne.mockResolvedValue(null);
      await expect(service.getWave('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateStatus()', () => {
    it('should transition planned -> pre-checks', async () => {
      waveRepo.__tx.findOne.mockResolvedValue(makeWave({ status: 'planned' }));
      waveRepo.__tx.save.mockResolvedValue(makeWave({ status: 'pre-checks' }));
      const result = await service.updateStatus('wave-1', 'pre-checks');
      expect(result.status).toBe('pre-checks');
    });

    it('should set actualCutover when transitioning to complete', async () => {
      waveRepo.__tx.findOne.mockResolvedValue(makeWave({ status: 'post-validation' }));
      waveRepo.__tx.save.mockImplementation(async (_entity, w: WaveEntity) => w);
      const result = await service.updateStatus('wave-1', 'complete');
      expect(result.actualCutover).toBeDefined();
    });

    it('should throw BadRequestException for invalid transition', async () => {
      waveRepo.__tx.findOne.mockResolvedValue(makeWave({ status: 'planned' }));
      await expect(service.updateStatus('wave-1', 'complete' as any)).rejects.toThrow(BadRequestException);
    });
  });

  describe('getSequence()', () => {
    it('should return sequence of asset IDs for a wave', async () => {
      const assets = [{ assetId: 'asset-1' }, { assetId: 'asset-2' }] as WaveAssetEntity[];
      assetRepo.find.mockResolvedValue(assets);
      const result = await service.getSequence('wave-1');
      expect(result.sequence).toEqual(['asset-1', 'asset-2']);
      expect(result.count).toBe(2);
    });
  });

  describe('generateChecklist()', () => {
    it('should generate 3 checklist items per asset', async () => {
      const assets = [{ waveId: 'wave-1', assetId: 'asset-1' }] as WaveAssetEntity[];
      assetRepo.find.mockResolvedValue(assets);
      checklistRepo.save.mockResolvedValue([]);
      await service.generateChecklist('wave-1');
      const savedItems = checklistRepo.save.mock.calls[0][0];
      expect(savedItems).toHaveLength(3);
      expect(savedItems[0].check).toBe('Pre-migration snapshot');
      expect(savedItems[1].check).toBe('Network connectivity verified');
      expect(savedItems[2].check).toBe('Backup completed');
    });
  });

  describe('getBoard()', () => {
    it('should bucket waves into status columns', async () => {
      const waves = [
        makeWave({ status: 'planned' }),
        makeWave({ id: 'wave-2', status: 'in-progress' }),
      ];
      waveRepo.find.mockResolvedValue(waves);
      const result = await service.getBoard('proj-1');
      expect(result.columns.planned).toHaveLength(1);
      expect(result.columns['in-progress']).toHaveLength(1);
      expect(result.columns.complete).toHaveLength(0);
    });
  });

  describe('getRollbackSteps()', () => {
    it('should return rollback steps in reverse order', async () => {
      const steps = [
        { order: 1, action: 'Step A', estimatedMinutes: 5, responsibleRole: 'engineer' },
        { order: 2, action: 'Step B', estimatedMinutes: 5, responsibleRole: 'engineer' },
        { order: 3, action: 'Step C', estimatedMinutes: 5, responsibleRole: 'engineer' },
      ];
      waveRepo.findOne.mockResolvedValue(makeWave({ rollbackSteps: steps as any }));
      const result = await service.getRollbackSteps('wave-1');
      expect(result.steps[0].action).toBe('Step C');
      expect(result.steps[2].action).toBe('Step A');
    });
  });

  describe('acquireLock()', () => {
    it('acquires the lock when no row exists for the resource yet', async () => {
      lockRepo.findOne.mockResolvedValue(null);
      lockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      const result = await service.acquireLock('wave-42-cutover', 'engineer-1');

      expect(result).toBe(true);
      expect(lockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ resource: 'wave-42-cutover', lockedBy: 'engineer-1', status: 'active' }),
      );
    });

    it('refuses to acquire when an active, unexpired lock already exists', async () => {
      lockRepo.findOne.mockResolvedValue({
        id: 'lock-1',
        resource: 'wave-42-cutover',
        lockedBy: 'someone-else',
        status: 'active',
        expiresAt: new Date(Date.now() + 60_000),
      });

      const result = await service.acquireLock('wave-42-cutover', 'engineer-1');

      expect(result).toBe(false);
      expect(lockRepo.save).not.toHaveBeenCalled();
    });

    it('re-acquires (updates in place, not insert) a lock that has expired', async () => {
      const existing = {
        id: 'lock-1',
        resource: 'wave-42-cutover',
        lockedBy: 'previous-owner',
        status: 'active',
        expiresAt: new Date(Date.now() - 60_000), // already expired
      };
      lockRepo.findOne.mockResolvedValue(existing);
      lockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      const result = await service.acquireLock('wave-42-cutover', 'engineer-2');

      expect(result).toBe(true);
      // Regression test: this must update the SAME row (same id), never
      // construct a fresh entity — `resource` has a unique DB constraint,
      // so inserting a second row for it previously threw an unhandled
      // unique-violation error instead of returning true/false.
      expect(lockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'lock-1', lockedBy: 'engineer-2', status: 'active' }),
      );
    });

    it('re-acquires (updates in place) a lock that was explicitly released', async () => {
      const existing = {
        id: 'lock-1',
        resource: 'wave-42-cutover',
        lockedBy: 'previous-owner',
        status: 'released',
        expiresAt: new Date(Date.now() + 60_000), // not yet expired, but released
      };
      lockRepo.findOne.mockResolvedValue(existing);
      lockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      const result = await service.acquireLock('wave-42-cutover', 'engineer-2');

      expect(result).toBe(true);
      expect(lockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'lock-1', lockedBy: 'engineer-2', status: 'active' }),
      );
    });
  });

  describe('releaseLock()', () => {
    it('marks an active lock as released', async () => {
      const lock = { id: 'lock-1', resource: 'wave-42-cutover', lockedBy: 'engineer-1', status: 'active' };
      lockRepo.findOne.mockResolvedValue(lock);
      lockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      const result = await service.releaseLock('wave-42-cutover', 'engineer-1');

      expect(result).toBe(true);
      expect(lockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'released' }));
    });

    it('returns false when no matching lock is found', async () => {
      lockRepo.findOne.mockResolvedValue(null);
      const result = await service.releaseLock('wave-42-cutover', 'engineer-1');
      expect(result).toBe(false);
      expect(lockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('extendLock()', () => {
    it('extends an active lock held by the caller', async () => {
      const lock = { id: 'lock-1', resource: 'wave-42-cutover', lockedBy: 'engineer-1', status: 'active', expiresAt: new Date() };
      lockRepo.findOne.mockResolvedValue(lock);
      lockRepo.save.mockImplementation((v: unknown) => Promise.resolve(v));

      const result = await service.extendLock('wave-42-cutover', 'engineer-1', 15);

      expect(result).toBe(true);
      expect(lockRepo.save).toHaveBeenCalled();
    });

    it('returns false when the lock is not active', async () => {
      lockRepo.findOne.mockResolvedValue({ id: 'lock-1', status: 'released' });
      const result = await service.extendLock('wave-42-cutover', 'engineer-1');
      expect(result).toBe(false);
      expect(lockRepo.save).not.toHaveBeenCalled();
    });
  });
});
