// ProWinTech Migration Suite — discovery service — feature module
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import { ScanProcessor } from './scan.processor';
import { AssetEntity } from './entities/asset.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([AssetEntity]),
    BullModule.registerQueue({ name: 'scan-jobs' }),
  ],
  controllers: [DiscoveryController],
  providers: [DiscoveryService, ScanProcessor],
})
export class DiscoveryModule {}
