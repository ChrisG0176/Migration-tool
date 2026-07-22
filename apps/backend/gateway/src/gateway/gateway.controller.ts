// ProWinTech Migration Suite — gateway service — proxy controller
import { Controller, All, Req, Res, Param, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { GatewayService } from './gateway.service';

@ApiTags('gateway')
@Controller()
export class GatewayController {
  constructor(private readonly gatewaySvc: GatewayService) {}

  @Get('health')
  @ApiOperation({ summary: 'Health check' })
  @ApiResponse({ status: 200, description: 'Service health' })
  health() {
    return { status: 'ok', service: 'gateway', version: '1.0.0', uptime: process.uptime(), timestamp: new Date().toISOString() };
  }

  @All('proxy/:service/*')
  @ApiOperation({ summary: 'Proxy request to downstream service' })
  async proxy(@Param('service') service: string, @Req() req: Request, @Res() res: Response) {
    return this.gatewaySvc.proxyRequest(service, req, res);
  }
}
