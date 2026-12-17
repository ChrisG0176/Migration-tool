import {
  Controller,
  Get,
  Header,
  HttpException,
  InternalServerErrorException,
  Logger,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalAuthService, InternalRoute } from '@pwt-ms/internal-auth';
import { AuditService } from '@pwt-ms/audit';
import { CredentialsService } from './credentials.service';
import { CredentialResolutionError, type ResolvedCredential } from './credentials.types';

const PURPOSE_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,63}$/i;

interface InternalRequest {
  headers: Record<string, string | string[] | undefined>;
}

function headerValue(req: InternalRequest, name: string): string | undefined {
  const v = req.headers?.[name];
  const s = Array.isArray(v) ? v[0] : v;
  return s ? s.slice(0, 128) : undefined;
}

/**
 * Internal resolve route (ADR-003/004): `GET /migration-center/internal/credentials/:id/secret`.
 *
 * HMAC only (`@InternalRoute()`, no `@Roles`/`@Public`); the gateway never forwards
 * `/internal/*`. Every call is audited as `credential.resolve` with actor
 * `system:<verified caller service>`. Decrypt failures answer a generic 500 without the
 * vault error code (the code is logged and audited).
 */
@ApiExcludeController()
@InternalRoute()
@Controller('internal/credentials')
export class InternalCredentialsController {
  private readonly logger = new Logger(InternalCredentialsController.name);

  constructor(
    private readonly service: CredentialsService,
    private readonly audit: AuditService,
  ) {}

  @Get(':id/secret')
  @Header('Cache-Control', 'no-store')
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: InternalRequest,
    @Query('purpose') purpose?: string,
    @Query('tenantId') tenantId?: string,
  ): Promise<ResolvedCredential> {
    const correlationId = headerValue(req, 'x-request-id');
    const caller = InternalAuthService.getCaller(req);
    if (!caller) {
      // Unreachable while the guards work; fail closed and leave a trace if they ever don't.
      await this.audit.record({
        actor: { id: 'system:unknown' },
        action: 'credential.resolve',
        target: { type: 'credential', id },
        outcome: 'denied',
        correlationId,
        details: { reason: 'unverified-caller' },
      });
      throw new UnauthorizedException();
    }

    const safePurpose = purpose && PURPOSE_PATTERN.test(purpose) ? purpose : undefined;
    try {
      return await this.service.resolveSecret(id, { actorId: `system:${caller}`, purpose: safePurpose, correlationId, tenantId });
    } catch (err) {
      if (err instanceof HttpException) throw err;
      if (!(err instanceof CredentialResolutionError)) {
        this.logger.error(`Credential ${id} resolve failed unexpectedly (${(err as Error)?.name ?? 'error'})`);
      }
      throw new InternalServerErrorException('Credential could not be resolved');
    }
  }
}
