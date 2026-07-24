// ProWinTech Migration Suite — gateway service — proxy controller
import { Controller, All, Req, Res, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { GatewayService } from './gateway.service';

@ApiTags('gateway')
@Controller()
export class GatewayController {
  constructor(private readonly gatewaySvc: GatewayService) {}

  @All('proxy/:service/*')
  @ApiOperation({ summary: 'Proxy request to downstream service' })
  async proxy(@Param('service') service: string, @Req() req: Request, @Res() res: Response) {
    return this.gatewaySvc.proxyRequest(service, req, res);
  }
}
