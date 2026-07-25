// ProWinTech Migration Suite — migration service — business logic
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WaveEntity } from './entities/wave.entity';
import { WaveAssetEntity } from './entities/wave-asset.entity';
import { ChecklistItemEntity } from './entities/checklist-item.entity';
import { IdempotencyKeyEntity } from './entities/idempotency-key.entity';
import { MigrationProgressEntity } from './entities/migration-progress.entity';
import { MigrationLockEntity } from './entities/migration-lock.entity';
import type { CreateWaveDto } from './dto/create-wave.dto';
import type { WaveStatus } from '@pwt-ms/types';

const VALID_TRANSITIONS: Record<WaveStatus, WaveStatus[]> = {
  planned: ['pre-checks'],
  'pre-checks': ['in-progress', 'planned'],
  'in-progress': ['post-validation', 'rolled-back', 'paused'],
  'post-validation': ['complete', 'rolled-back'],
  complete: [],
  'rolled-back': ['planned'],
  paused: ['in-progress', 'rolled-back'],
};

@Injectable()
export class MigrationService {
  constructor(
    @InjectRepository(WaveEntity) private readonly waveRepo: Repository<WaveEntity>,
    @InjectRepository(WaveAssetEntity) private readonly assetRepo: Repository<WaveAssetEntity>,
    @InjectRepository(ChecklistItemEntity) private readonly checklistRepo: Repository<ChecklistItemEntity>,
    @InjectRepository(IdempotencyKeyEntity) private readonly idempotencyRepo: Repository<IdempotencyKeyEntity>,
    @InjectRepository(MigrationProgressEntity) private readonly progressRepo: Repository<MigrationProgressEntity>,
    @InjectRepository(MigrationLockEntity) private readonly lockRepo: Repository<MigrationLockEntity>,
  ) {}

  async createWave(dto: CreateWaveDto) {
    return this.waveRepo.manager.transaction(async (transactionManager) => {
      if (dto.idempotencyKey) {
        const existingKey = await transactionManager.findOne(IdempotencyKeyEntity, {
          where: { key: dto.idempotencyKey },
        });
        if (existingKey && existingKey.status === 'completed') {
          return existingKey.response as unknown as WaveEntity;
        }
      }
      const wave = await transactionManager.save(WaveEntity, { ...dto, status: 'planned', rollbackSteps: [] });
      if (dto.idempotencyKey) {
        const idempotencyKey = new IdempotencyKeyEntity();
        idempotencyKey.key = dto.idempotencyKey;
        idempotencyKey.operation = 'createWave';
        idempotencyKey.response = wave as unknown as Record<string, unknown>;
        idempotencyKey.status = 'completed';
        idempotencyKey.expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await transactionManager.save(IdempotencyKeyEntity, idempotencyKey);
      }
      return wave;
    });
  }
  async listWaves(projectId: string) { return this.waveRepo.find({ where: { projectId }, order: { waveNumber: 'ASC' } }); }
  async getWave(id: string) {
    const wave = await this.waveRepo.findOne({ where: { id } });
    if (!wave) throw new NotFoundException('Wave not found');
    return wave;
  }
  async updateStatus(id: string, status: WaveStatus) {
    return this.waveRepo.manager.transaction(async (transactionManager) => {
      const wave = await transactionManager.findOne(WaveEntity, { where: { id } });
      if (!wave) throw new NotFoundException('Wave not found');
      const allowed = VALID_TRANSITIONS[wave.status] ?? [];
      if (!allowed.includes(status)) throw new BadRequestException('Invalid status transition: ' + wave.status + ' -> ' + status);
      wave.status = status;
      if (status === 'complete') wave.actualCutover = new Date();
      return transactionManager.save(WaveEntity, wave);
    });
  }
  async getSequence(waveId: string) {
    const assets = await this.assetRepo.find({ where: { waveId } });
    return { waveId, sequence: assets.map((a) => a.assetId), count: assets.length };
  }
  async generateChecklist(waveId: string) {
    const assets = await this.assetRepo.find({ where: { waveId } });
    const items = assets.flatMap((a) => [
      { waveId, assetId: a.assetId, check: 'Pre-migration snapshot', status: 'pending' },
      { waveId, assetId: a.assetId, check: 'Network connectivity verified', status: 'pending' },
      { waveId, assetId: a.assetId, check: 'Backup completed', status: 'pending' },
    ]);
    return this.checklistRepo.save(items as Partial<ChecklistItemEntity>[]);
  }
  async updateChecklistItem(itemId: string, data: { status: string; notes?: string; completedBy?: string }) {
    await this.checklistRepo.update(itemId, data as Partial<ChecklistItemEntity>);
    return this.checklistRepo.findOne({ where: { id: itemId } });
  }
  async getBoard(projectId: string) {
    const waves = await this.listWaves(projectId);
    const columns: Record<WaveStatus, typeof waves> = { planned: [], 'pre-checks': [], 'in-progress': [], 'post-validation': [], complete: [], 'rolled-back': [], paused: [] };
    waves.forEach((w) => { if (columns[w.status]) columns[w.status].push(w); });
    return { projectId, columns };
  }
  async getRollbackSteps(waveId: string) {
    const wave = await this.getWave(waveId);
    return { waveId, steps: [...wave.rollbackSteps].reverse() };
  }

  async getProgress(waveId: string) {
    const progress = await this.progressRepo.findOne({ where: { waveId } });
    if (!progress) {
      return {
        waveId,
        currentStep: 0,
        totalSteps: 0,
        percentage: 0,
        currentOperation: 'not-started',
        status: 'pending',
      };
    }
    return progress;
  }

  async updateProgress(
    waveId: string,
    data: {
      currentStep?: number;
      totalSteps?: number;
      currentOperation?: string;
      metadata?: Record<string, unknown>;
      status?: string;
    },
  ) {
    const progress = await this.progressRepo.findOne({ where: { waveId } });
    if (!progress) {
      const newProgress = new MigrationProgressEntity();
      newProgress.waveId = waveId;
      newProgress.currentStep = data.currentStep ?? 0;
      newProgress.totalSteps = data.totalSteps ?? 0;
      newProgress.currentOperation = data.currentOperation ?? 'starting';
      newProgress.percentage = data.totalSteps ? (data.currentStep ?? 0) / data.totalSteps * 100 : 0;
      newProgress.metadata = data.metadata ?? {};
      newProgress.status = data.status ?? 'in-progress';
      if (newProgress.totalSteps > 0) {
        const avgTimePerStep = 60000;
        const remainingSteps = newProgress.totalSteps - newProgress.currentStep;
        newProgress.estimatedCompletionAt = new Date(Date.now() + remainingSteps * avgTimePerStep);
      }
      return this.progressRepo.save(newProgress);
    }

    if (data.currentStep !== undefined) progress.currentStep = data.currentStep;
    if (data.totalSteps !== undefined) progress.totalSteps = data.totalSteps;
    if (data.currentOperation !== undefined) progress.currentOperation = data.currentOperation;
    if (data.metadata !== undefined) progress.metadata = data.metadata;
    if (data.status !== undefined) progress.status = data.status;

    if (progress.totalSteps > 0) {
      progress.percentage = (progress.currentStep / progress.totalSteps) * 100;
      const avgTimePerStep = 60000;
      const remainingSteps = progress.totalSteps - progress.currentStep;
      progress.estimatedCompletionAt = new Date(Date.now() + remainingSteps * avgTimePerStep);
    }

    return this.progressRepo.save(progress);
  }

  async acquireLock(resource: string, lockedBy: string, ttlMinutes: number = 30): Promise<boolean> {
    // `resource` has a unique DB constraint, so once any lock row exists for
    // it, acquiring the lock again must always UPDATE that same row rather
    // than INSERT a new one - even after the previous lock expired or was
    // released. The previous implementation tried to `delete()` stale rows
    // first using an exact-equality timestamp filter (`expiresAt = now`),
    // which essentially never matches a real row, so the cleanup was a
    // no-op; every re-acquisition of a previously-used resource then hit
    // `save(new MigrationLockEntity())`, which throws an unhandled Postgres
    // unique-constraint violation instead of returning `true`/`false`.
    const existingLock = await this.lockRepo.findOne({ where: { resource } });

    if (existingLock && existingLock.status === 'active' && existingLock.expiresAt > new Date()) {
      return false;
    }

    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    if (existingLock) {
      existingLock.lockedBy = lockedBy;
      existingLock.expiresAt = expiresAt;
      existingLock.status = 'active';
      await this.lockRepo.save(existingLock);
      return true;
    }

    const lock = new MigrationLockEntity();
    lock.resource = resource;
    lock.lockedBy = lockedBy;
    lock.expiresAt = expiresAt;
    lock.status = 'active';
    await this.lockRepo.save(lock);
    return true;
  }

  async releaseLock(resource: string, lockedBy: string): Promise<boolean> {
    const lock = await this.lockRepo.findOne({ where: { resource, lockedBy } });
    if (!lock) {
      return false;
    }
    lock.status = 'released';
    await this.lockRepo.save(lock);
    return true;
  }

  async extendLock(resource: string, lockedBy: string, ttlMinutes: number = 30): Promise<boolean> {
    const lock = await this.lockRepo.findOne({ where: { resource, lockedBy } });
    if (!lock || lock.status !== 'active') {
      return false;
    }
    lock.expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
    await this.lockRepo.save(lock);
    return true;
  }
}
