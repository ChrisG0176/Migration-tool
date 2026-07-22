import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { MetricsService } from './metrics.service';

let PublicDecorator: (() => MethodDecorator & ClassDecorator) | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ag = require('@pwt-ms/auth-guard') as { Public?: () => MethodDecorator & ClassDecorator };
  if (ag.Public) PublicDecorator = ag.Public;
} catch { /* auth-guard not available */ }

function MaybePublic(): MethodDecorator & ClassDecorator {
  if (PublicDecorator) return PublicDecorator();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (() => {}) as unknown as MethodDecorator & ClassDecorator;
}

@ApiTags('metrics')
@Controller()
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get('metrics')
  @MaybePublic()
  @Header('Cache-Control', 'no-cache, no-store, must-revalidate')
  @ApiOperation({ summary: 'Prometheus metrics endpoint' })
  async getMetricsEndpoint(@Res() res: Response): Promise<void> {
    const output = await this.metricsService.getMetrics();
    res
      .status(200)
      .header('Content-Type', this.metricsService.getContentType())
      .send(output);
  }
}
