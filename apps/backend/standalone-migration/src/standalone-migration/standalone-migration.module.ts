import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { StandaloneMigrationController } from './standalone-migration.controller';
import { StandaloneMigrationService } from './standalone-migration.service';
import { StandaloneMigrationProcessor } from './standalone-migration.processor';
import { StandaloneMigrationPlanEntity } from './entities/standalone-migration-plan.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([StandaloneMigrationPlanEntity]),
    BullModule.registerQueue({ name: 'standalone-migration' }),
  ],
  controllers: [StandaloneMigrationController],
  providers: [StandaloneMigrationService, StandaloneMigrationProcessor],
})
export class StandaloneMigrationModule {}
