// ProWinTech Migration Suite — topology service — feature module
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TopologyController } from './topology.controller';
import { TopologyService } from './topology.service';
import { TopologySnapshotEntity } from './entities/topology-snapshot.entity';
@Module({
  imports: [TypeOrmModule.forFeature([TopologySnapshotEntity])],
  controllers: [TopologyController],
  providers: [TopologyService],
})
export class TopologyModule {}
