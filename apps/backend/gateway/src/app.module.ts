import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { z } from 'zod';
import { HealthModule } from '@pwt-ms/health';
import { LoggerModule } from '@pwt-ms/logger';
import { MetricsModule } from '@pwt-ms/metrics';
import { NfThrottlerModule } from '@pwt-ms/throttler';
import { InternalAuthModule } from '@pwt-ms/internal-auth';
import { GatewayModule } from './gateway/gateway.module';

const EnvSchema = z.object({
  PWT_MS_GATEWAY_PORT: z.coerce.number().default(3100),
  PWT_MS_KEYCLOAK_JWKS_URI: z.string().url(),
  PWT_MS_KEYCLOAK_ISSUER: z.string().url(),
  PWT_MS_KEYCLOAK_AUDIENCE: z.string().default('account'),
  PWT_MS_CORS_ORIGINS: z.string().default(''),
  PWT_MS_INTERNAL_AUTH_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (env) => EnvSchema.parse(env) }),
    HealthModule.forRoot({ database: false }),
    LoggerModule,
    MetricsModule,
    NfThrottlerModule,
    InternalAuthModule,
    HttpModule.register({ timeout: 30000, maxRedirects: 3 }),
    GatewayModule,
  ],
})
export class AppModule {}
