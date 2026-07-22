import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { HyperVMigrationController } from './hyperv-migration.controller';
import { HyperVMigrationService } from './hyperv-migration.service';
import { HyperVMigrationProcessor } from './hyperv-migration.processor';
import { HyperVMigrationPlanEntity } from './entities/hyperv-migration-plan.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([HyperVMigrationPlanEntity]),
    BullModule.registerQueue({ name: 'hyperv-migration' }),
  ],
  controllers: [HyperVMigrationController],
  providers: [HyperVMigrationService, HyperVMigrationProcessor],
})
export class HyperVMigrationModule {}
