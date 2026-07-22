import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MigrationProjectController } from './migration-project.controller';
import { MigrationProjectService } from './migration-project.service';
import { MigrationProjectEntity } from './entities/migration-project.entity';
import { MigrationPhaseEntity } from './entities/migration-phase.entity';
import { MigrationTaskEntity } from './entities/migration-task.entity';
import { MigrationCheckpointEntity } from './entities/migration-checkpoint.entity';
import { MigrationRollbackEntity } from './entities/migration-rollback.entity';
import { ActivityLogEntity } from './entities/activity-log.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MigrationProjectEntity, MigrationPhaseEntity, MigrationTaskEntity,
      MigrationCheckpointEntity, MigrationRollbackEntity, ActivityLogEntity,
    ]),
  ],
  controllers: [MigrationProjectController],
  providers: [MigrationProjectService],
  exports: [MigrationProjectService],
})
export class MigrationProjectModule {}
