import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { ValidationController } from './validation.controller';
import { ValidationService } from './validation.service';
import { ValidationProcessor } from './validation.processor';
import { MigrationValidationEntity } from './entities/migration-validation.entity';
import { ValidationAcceptanceEntity } from './entities/validation-acceptance.entity';
import { ValidationExecutionEvidenceEntity } from './entities/validation-execution-evidence.entity';
import { ValidationProbeRegistry } from './probes/validation-probe.registry';
import { InternalValidationController } from './internal-validation.controller';
import { HttpHealthProbe } from './probes/http-health.probe';
import { TcpHealthProbe } from './probes/tcp-health.probe';

@Module({
  imports: [
    TypeOrmModule.forFeature([MigrationValidationEntity, ValidationAcceptanceEntity, ValidationExecutionEvidenceEntity]),
    BullModule.registerQueue({ name: 'validation-jobs' }),
  ],
  controllers: [ValidationController, InternalValidationController],
  providers: [
    ValidationService, ValidationProcessor, ValidationProbeRegistry, HttpHealthProbe, TcpHealthProbe,
    {
      provide: 'REGISTER_HTTP_HEALTH_PROBE',
      inject: [ValidationProbeRegistry, HttpHealthProbe],
      useFactory: (registry: ValidationProbeRegistry, probe: HttpHealthProbe) => {
        registry.register('http-health', probe.run.bind(probe));
        return true;
      },
    },
    {
      provide: 'REGISTER_TCP_HEALTH_PROBE',
      inject: [ValidationProbeRegistry, TcpHealthProbe],
      useFactory: (registry: ValidationProbeRegistry, probe: TcpHealthProbe) => {
        registry.register('tcp-health', probe.run.bind(probe));
        return true;
      },
    },
  ],
})
export class ValidationModule {}
