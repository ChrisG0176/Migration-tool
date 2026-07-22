import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { HyperVInventoryController } from './hyperv-inventory.controller';
import { HyperVInventoryService } from './hyperv-inventory.service';
import { HyperVDiscoveryProcessor } from './hyperv-discovery.processor';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './entities/hyperv-cluster.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([HyperVHostEntity, HyperVVMEntity, HyperVClusterEntity]),
    BullModule.registerQueue({ name: 'hyperv-discovery' }),
  ],
  controllers: [HyperVInventoryController],
  providers: [HyperVInventoryService, HyperVDiscoveryProcessor],
  exports: [HyperVInventoryService],
})
export class HyperVInventoryModule {}
