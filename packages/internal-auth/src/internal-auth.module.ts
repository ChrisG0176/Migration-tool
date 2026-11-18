import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { InternalAuthService } from './internal-auth.service';
import { InternalAuthGuard } from './internal-auth.guard';
import { InternalServiceClient } from './internal-service.client';
import { INTERNAL_REQUEST_VERIFIER } from './internal-auth.constants';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    InternalAuthService,
    InternalServiceClient,
    // Consumed (optionally, by string token) by @pwt-ms/auth-guard JwtAuthGuard
    // to enforce HMAC instead of a user JWT on @InternalRoute() routes.
    { provide: INTERNAL_REQUEST_VERIFIER, useExisting: InternalAuthService },
    { provide: APP_GUARD, useClass: InternalAuthGuard },
  ],
  exports: [InternalAuthService, InternalServiceClient, INTERNAL_REQUEST_VERIFIER],
})
export class InternalAuthModule {}
