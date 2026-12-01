import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { ValidationController } from './validation.controller';
import { ValidationService } from './validation.service';
import { ValidationProcessor } from './validation.processor';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import { ValidationAcceptanceEntity } from './entities/validation-acceptance.entity';
import { ValidationProbeRegistry } from './probes/validation-probe.registry';

@Module({
  imports: [
    TypeOrmModule.forFeature([MigrationValidationEntity, ValidationAcceptanceEntity]),
    BullModule.registerQueue({ name: 'validation-jobs' }),
  ],
  controllers: [ValidationController],
  providers: [ValidationService, ValidationProcessor, ValidationProbeRegistry],
})
export class ValidationModule {}
