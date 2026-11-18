import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalAuthService, InternalRoute } from '@pwt-ms/internal-auth';
import { redactSecrets, type AuditRecord } from '@pwt-ms/audit';
import { RepositoryAuditSink } from './repository-audit.sink';
import { IngestAuditEventDto } from './dto/ingest-audit-event.dto';

const PG_UNIQUE_VIOLATION = '23505';

/**
 * Internal audit ingest (M0-06): `POST /migration-center/internal/audit-events`.
 *
 * Receives records from HttpAuditSink in other services (HMAC only, `@InternalRoute()`).
 * - Shape validated by IngestAuditEventDto (global ValidationPipe, whitelist).
 * - `details` is redacted again; a sender cannot bypass redaction.
 * - Anti-spoofing: the stored `service` is always the HMAC-verified caller. If the body
 *   claims another service, the claim is kept as `details.claimedService` (both recorded).
 */
@ApiExcludeController()
@InternalRoute()
@Controller('internal/audit-events')
export class InternalAuditEventsController {
  private readonly logger = new Logger(InternalAuditEventsController.name);

  constructor(private readonly sink: RepositoryAuditSink) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async ingest(@Body() dto: IngestAuditEventDto, @Req() req: unknown): Promise<{ id: string }> {
    const caller = InternalAuthService.getCaller(req);
    if (!caller) throw new UnauthorizedException();

    const details = redactSecrets(dto.details ?? {});
    if (dto.service !== caller) details['claimedService'] = dto.service;

    const record: AuditRecord = {
      id: dto.id,
      timestamp: dto.timestamp,
      service: caller,
      actor: {
        id: dto.actor.id,
        ...(dto.actor.username !== undefined ? { username: dto.actor.username } : {}),
        ...(dto.actor.roles ? { roles: [...dto.actor.roles] } : {}),
      },
      action: dto.action,
      outcome: dto.outcome,
      details,
    };
    if (dto.target) record.target = { type: dto.target.type, ...(dto.target.id ? { id: dto.target.id } : {}) };
    if (dto.correlationId) record.correlationId = dto.correlationId;

    try {
      await this.sink.write(record);
    } catch (err) {
      const code = (err as { driverError?: { code?: string }; code?: string })?.driverError?.code
        ?? (err as { code?: string })?.code;
      if (code === PG_UNIQUE_VIOLATION) throw new ConflictException('Audit event already recorded');
      this.logger.error(`Audit event ${dto.id} from ${caller} could not be stored: ${code ?? (err as Error)?.name ?? 'error'}`);
      throw new InternalServerErrorException('Audit event could not be stored');
    }
    return { id: record.id };
  }
}
