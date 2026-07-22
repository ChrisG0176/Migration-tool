// ProWinTech Migration Suite — migration service — feature module
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MigrationController } from './migration.controller';
import { MigrationService } from './migration.service';
import { WaveEntity } from './entities/wave.entity';
import { WaveAssetEntity } from './entities/wave-asset.entity';
import { ChecklistItemEntity } from './entities/checklist-item.entity';
import { IdempotencyKeyEntity } from './entities/idempotency-key.entity';
import { MigrationProgressEntity } from './entities/migration-progress.entity';
import { MigrationLockEntity } from './entities/migration-lock.entity';

@Module({
  imports: [TypeOrmModule.forFeature([
    WaveEntity,
    WaveAssetEntity,
    ChecklistItemEntity,
    IdempotencyKeyEntity,
    MigrationProgressEntity,
    MigrationLockEntity,
  ])],
  controllers: [MigrationController],
  providers: [MigrationService],
})
export class MigrationModule {}
