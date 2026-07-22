// ProWinTech Migration Suite — gateway service — gateway feature module
import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { GatewayController } from './gateway.controller';
import { GatewayService } from './gateway.service';
import { TopologyGateway } from './topology.gateway';
import { MigrationCenterGateway } from './migration-center.gateway';
import { WS_JWT_VALIDATOR } from './ws-jwt-validator.interface';

@Module({
  imports: [HttpModule],
  controllers: [GatewayController],
  providers: [
    GatewayService,
    { provide: WS_JWT_VALIDATOR, useExisting: GatewayService },
    TopologyGateway,
    MigrationCenterGateway,
  ],
})
export class GatewayModule {}
