import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RunbookEntity } from './entities/runbook.entity';
import { AiRunbookController } from './ai-runbook.controller';
import { AiRunbookService } from './ai-runbook.service';

// Observability (structured logging, metrics, tracing) is already provided
// suite-wide by @pwt-ms/logger, @pwt-ms/metrics, and @pwt-ms/tracing's
// initTelemetry() (see AppModule/main.ts) - the same pattern every other
// service uses. This previously also pulled in ObservabilityModule and
// AiCoreModule from @pwt-ms/cloudsuite-bridge, which depends on file:
// paths outside this repository (packages/cloudsuite-bridge/package.json)
// and made this service's Docker image and `npm ci` unbuildable from a
// clean clone - confirmed by a real `docker build` failure, not assumed.
@Module({
  imports: [
    TypeOrmModule.forFeature([RunbookEntity]),
  ],
  controllers: [AiRunbookController],
  providers: [AiRunbookService],
  exports: [AiRunbookService],
})
export class AiRunbookModule {}
