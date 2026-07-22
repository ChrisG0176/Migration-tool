import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { InternalAuthService } from './internal-auth.service';
import { InternalAuthGuard } from './internal-auth.guard';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    InternalAuthService,
    { provide: APP_GUARD, useClass: InternalAuthGuard },
  ],
  exports: [InternalAuthService],
})
export class InternalAuthModule {}
