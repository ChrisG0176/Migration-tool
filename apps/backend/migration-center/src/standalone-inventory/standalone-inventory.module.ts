import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { StandaloneInventoryController } from './standalone-inventory.controller';
import { InternalStandaloneInventoryController } from './internal-standalone-inventory.controller';
import { StandaloneInventoryService } from './standalone-inventory.service';
import { PhysicalDiscoveryProcessor } from './physical-discovery.processor';
import { PhysicalResyncScheduler } from './physical-resync.scheduler';
import { StandaloneServerCredentialReferenceChecker } from './standalone-server-credential.checker';
import { PHYSICAL_ADAPTER_FACTORY, PHYSICAL_DISCOVERY_QUEUE, defaultPhysicalAdapterFactory } from './standalone-inventory.constants';
import { StandaloneServerEntity } from './entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from './entities/standalone-discovery-run.entity';
import { CredentialsModule } from '../credentials/credentials.module';
import { MigrationProjectModule } from '../migration-project/migration-project.module';
import { PhysicalQueueHealthRegistration } from '../queue-health-registration';

/**
 * Physical servers: registration, discovery runs and inventory (M2-05). AuditService comes from the
 * global AuditModule. The production adapter factory builds the real Windows (WinRM) and Linux (SSH)
 * inventory adapters; tests inject one with fake transports.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([StandaloneServerEntity, StandaloneDiscoveryRunEntity]),
    BullModule.registerQueue({ name: PHYSICAL_DISCOVERY_QUEUE }),
    CredentialsModule,
    MigrationProjectModule,
  ],
  controllers: [StandaloneInventoryController, InternalStandaloneInventoryController],
  providers: [
    { provide: PHYSICAL_ADAPTER_FACTORY, useValue: defaultPhysicalAdapterFactory },
    StandaloneInventoryService,
    PhysicalDiscoveryProcessor,
    PhysicalResyncScheduler,
    StandaloneServerCredentialReferenceChecker,
    PhysicalQueueHealthRegistration,
  ],
  exports: [StandaloneInventoryService],
})
export class StandaloneInventoryModule {}
