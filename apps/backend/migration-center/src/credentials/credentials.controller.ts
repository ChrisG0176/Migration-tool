import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, CurrentUser, Roles, type JwtPayload } from '@pwt-ms/auth-guard';
import { CredentialsService } from './credentials.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import type { CredentialMetadata, CredentialRotationResult } from './credentials.types';

/**
 * Public credential API (`/migration-center/credentials`, ADR-004).
 * Every response is metadata only; the secret is write-only.
 */
@ApiTags('credentials')
@ApiBearerAuth()
@Controller('credentials')
export class CredentialsController {
  constructor(private readonly service: CredentialsService) {}

  @Post()
  @Roles('admin')
  @ApiOperation({ summary: 'Store a credential (secret is write-only, encrypted at rest); returns metadata' })
  create(
    @Body() dto: CreateCredentialDto,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<CredentialMetadata> {
    return tenantId ? this.service.create(dto, user, requestId, tenantId) : this.service.create(dto, user, requestId);
  }

  @Post('rotate-master-key')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-encrypt credentials under the active master-key version; returns counts only' })
  rotateMasterKey(
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<CredentialRotationResult> {
    return this.service.rotateMasterKey(user, requestId, tenantId);
  }

  @Get()
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'List credentials (metadata only)' })
  @ApiQuery({ name: 'migrationProjectId', required: false })
  list(@Query('migrationProjectId', new ParseUUIDPipe({ optional: true })) migrationProjectId?: string, @CurrentTenant() tenantId?: string): Promise<CredentialMetadata[]> {
    return tenantId ? this.service.list(migrationProjectId, tenantId) : this.service.list(migrationProjectId);
  }

  @Get(':id')
  @Roles('admin', 'engineer')
  @ApiOperation({ summary: 'Get one credential (metadata only)' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentTenant() tenantId?: string): Promise<CredentialMetadata> {
    return tenantId ? this.service.get(id, tenantId) : this.service.get(id);
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a credential (409 while referenced)' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Headers('x-request-id') requestId?: string,
    @CurrentTenant() tenantId?: string,
  ): Promise<void> {
    return tenantId ? this.service.remove(id, user, requestId, tenantId) : this.service.remove(id, user, requestId);
  }
}
