import { Controller, Get, Headers, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { QueueOperationsService } from './queue-operations.service';

@ApiTags('queue-operations')
@ApiBearerAuth()
@Controller('operations/queues')
export class QueueOperationsController {
  constructor(private readonly service: QueueOperationsService) {}

  @Get(':queue/failed')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'List failed/dead-letter jobs without exposing job payloads' })
  failed(@Param('queue') queue: string, @Query('limit', new ParseIntPipe({ optional: true })) limit?: number) {
    return this.service.failed(queue, limit);
  }

  @Post(':queue/failed/:id/retry')
  @Roles('admin')
  @ApiOperation({ summary: 'Explicitly retry one failed job' })
  retry(
    @Param('queue') queue: string,
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
  ) {
    return this.service.retry(queue, id, user, requestId);
  }
}
