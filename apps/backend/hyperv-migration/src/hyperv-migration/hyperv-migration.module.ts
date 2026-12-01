import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { HyperVMigrationController } from './hyperv-migration.controller';
import { HyperVMigrationService } from './hyperv-migration.service';
import { HyperVMigrationProcessor } from './hyperv-migration.processor';
import { HyperVMigrationPlanEntity } from './entities/hyperv-migration-plan.entity';
import { MigrationStepEntity } from './entities/migration-step.entity';
import { PlanApprovalEntity } from './entities/plan-approval.entity';
import { PlanEventEntity } from './entities/plan-event.entity';
import { HyperVExportImportExecutor } from './hyperv-export-import.executor';
import { WinRmHyperVCapabilityProbe } from './hyperv-capability-probe';

@Module({
  imports: [
    TypeOrmModule.forFeature([HyperVMigrationPlanEntity, MigrationStepEntity, PlanApprovalEntity, PlanEventEntity]),
    BullModule.registerQueue({ name: 'hyperv-migration' }),
  ],
  controllers: [HyperVMigrationController],
  providers: [HyperVMigrationService, HyperVMigrationProcessor, HyperVExportImportExecutor, WinRmHyperVCapabilityProbe],
})
export class HyperVMigrationModule {}
