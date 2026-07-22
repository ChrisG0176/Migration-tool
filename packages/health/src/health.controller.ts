import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '@pwt-ms/auth-guard';

@ApiTags('health')
@Controller()
export class HealthController {
  @Get('health')
  @Public()
  @ApiOperation({ summary: 'Liveness probe' })
  liveness(): { status: string; uptime: number; timestamp: string } {
    return { status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() };
  }

  @Get('readiness')
  @Public()
  @ApiOperation({ summary: 'Readiness probe' })
  readiness(): { status: string; uptime: number; timestamp: string } {
    return { status: 'ready', uptime: process.uptime(), timestamp: new Date().toISOString() };
  }
}
