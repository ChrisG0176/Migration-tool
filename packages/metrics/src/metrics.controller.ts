import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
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
  return (() => {}) as unknown as MethodDecorator & ClassDecorator;
}

@ApiTags('metrics')
@Controller()
// The global ThrottlerGuard (see @pwt-ms/throttler) applies every named
// throttler tier - including "auth" (limit: 10/60s) - to every route by
// default, with nothing scoping "auth" to actual auth endpoints. Prometheus
// scraping this endpoint every 15s could exceed that on its own and get
// blocked for 5 minutes (blockDuration: 300), breaking metrics collection
// under completely normal operation. Confirmed live.
// Bare @SkipThrottle() only skips a tier literally named "default" - it
// must name each configured tier ("global", "auth" - see throttler.module.ts)
// explicitly, or it's a silent no-op that skips nothing.
@SkipThrottle({ global: true, auth: true })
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
