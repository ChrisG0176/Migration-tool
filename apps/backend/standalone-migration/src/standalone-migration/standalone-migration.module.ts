import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { StandaloneMigrationController } from './standalone-migration.controller';
import { StandaloneMigrationService } from './standalone-migration.service';
import { StandaloneMigrationProcessor } from './standalone-migration.processor';
import { StandaloneMigrationPlanEntity } from './entities/standalone-migration-plan.entity';
import { MigrationStepEntity } from './entities/migration-step.entity';
import { PlanApprovalEntity } from './entities/plan-approval.entity';
import { PlanEventEntity } from './entities/plan-event.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([StandaloneMigrationPlanEntity, MigrationStepEntity, PlanApprovalEntity, PlanEventEntity]),
    BullModule.registerQueue({ name: 'standalone-migration' }),
  ],
  controllers: [StandaloneMigrationController],
  providers: [StandaloneMigrationService, StandaloneMigrationProcessor],
})
export class StandaloneMigrationModule {}
