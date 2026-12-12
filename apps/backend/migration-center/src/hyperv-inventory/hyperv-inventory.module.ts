import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { HyperVInventoryController } from './hyperv-inventory.controller';
import { InternalHyperVInventoryController } from './internal-hyperv-inventory.controller';
import { HyperVInventoryService } from './hyperv-inventory.service';
import { HyperVDiscoveryProcessor } from './hyperv-discovery.processor';
import { HyperVResyncScheduler } from './hyperv-resync.scheduler';
import { HyperVHostCredentialReferenceChecker } from './hyperv-host-credential.checker';
import { HyperVAdapter } from '@pwt-ms/discovery-adapters';
import { HYPERV_ADAPTER, HYPERV_DISCOVERY_QUEUE } from './hyperv-inventory.constants';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './entities/hyperv-cluster.entity';
import { HyperVSwitchEntity } from './entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from './entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from './entities/hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from './entities/hyperv-discovery-run.entity';
import { CredentialsModule } from '../credentials/credentials.module';
import { MigrationProjectModule } from '../migration-project/migration-project.module';
import { HyperVQueueHealthRegistration } from '../queue-health-registration';

/** Production adapter; tests inject one built with a fake WinRM client factory. */
const hypervAdapterProvider = { provide: HYPERV_ADAPTER, useFactory: (): HyperVAdapter => new HyperVAdapter() };

/** Hyper-V hosts, discovery runs and stable inventory (M1-06). AuditService comes from the global AuditModule. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      HyperVHostEntity, HyperVVMEntity, HyperVClusterEntity, HyperVSwitchEntity,
      HyperVVmDiskEntity, HyperVVmNicEntity, HyperVDiscoveryRunEntity,
    ]),
    BullModule.registerQueue({ name: HYPERV_DISCOVERY_QUEUE }),
    CredentialsModule,
    MigrationProjectModule,
  ],
  controllers: [HyperVInventoryController, InternalHyperVInventoryController],
  providers: [
    hypervAdapterProvider,
    HyperVInventoryService,
    HyperVDiscoveryProcessor,
    HyperVResyncScheduler,
    HyperVHostCredentialReferenceChecker,
    HyperVQueueHealthRegistration,
  ],
  exports: [HyperVInventoryService],
})
export class HyperVInventoryModule {}
