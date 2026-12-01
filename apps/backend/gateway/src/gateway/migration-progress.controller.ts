import { Body, Controller, Logger, Post } from '@nestjs/common';
import { InternalRoute } from '@pwt-ms/internal-auth';
import { MigrationCenterGateway } from './migration-center.gateway';

interface MigrationProgressEvent {
  projectId: string;
  planId: string;
  planType: 'hyperv' | 'standalone';
  step: string;
  status: 'running' | 'succeeded' | 'failed';
  progress: number;
  error?: string;
}

/** Receives authenticated worker progress and relays it to Socket.IO clients. */
@Controller('gateway/internal')
export class MigrationProgressController {
  private readonly logger = new Logger(MigrationProgressController.name);

  constructor(private readonly migrationGateway: MigrationCenterGateway) {}

  @InternalRoute()
  @Post('migration-progress')
  async publish(@Body() event: MigrationProgressEvent): Promise<{ accepted: true }> {
    if (!event?.projectId || !event.planId || !event.step || !event.planType) {
      throw new Error('Invalid migration progress event');
    }
    if (!Number.isInteger(event.progress) || event.progress < 0 || event.progress > 100) {
      throw new Error('Migration progress must be an integer from 0 to 100');
    }
    this.migrationGateway.broadcastExecutionUpdate(event.projectId, event);
    this.logger.debug(`Relayed ${event.planType} progress for plan ${event.planId}: ${event.progress}%`);
    return { accepted: true };
  }
}
