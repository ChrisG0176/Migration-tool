import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiCoreModule, ObservabilityModule } from '@pwt-ms/cloudsuite-bridge';
import { RunbookEntity } from './entities/runbook.entity';
import { AiRunbookController } from './ai-runbook.controller';
import { AiRunbookService } from './ai-runbook.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([RunbookEntity]),
    ObservabilityModule.forRoot({ serviceName: 'pwt-ms-ai-runbook' }),
    AiCoreModule,
  ],
  controllers: [AiRunbookController],
  providers: [AiRunbookService],
  exports: [AiRunbookService],
})
export class AiRunbookModule {}
