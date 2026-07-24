import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { z } from 'zod';
import { AuthGuardModule } from '@pwt-ms/auth-guard';
import { HealthModule } from '@pwt-ms/health';
import { LoggerModule } from '@pwt-ms/logger';
import { MetricsModule } from '@pwt-ms/metrics';
import { NfThrottlerModule } from '@pwt-ms/throttler';
import { InternalAuthModule } from '@pwt-ms/internal-auth';
import { TroubleshootModule } from './troubleshoot/troubleshoot.module';
import { TroubleshootSessionEntity } from './troubleshoot/entities/troubleshoot-session.entity';
import { KnownIssueEntity } from './troubleshoot/entities/known-issue.entity';

const EnvSchema = z.object({
  PWT_MS_TROUBLESHOOT_PORT: z.coerce.number().default(3110),
  PWT_MS_DB_HOST: z.string().min(1), PWT_MS_DB_PORT: z.coerce.number().default(5432),
  PWT_MS_DB_USER: z.string().min(1), PWT_MS_DB_PASS: z.string().min(1), PWT_MS_DB_NAME: z.string().min(1),
  PWT_MS_AI_PROVIDER: z.enum(['claude', 'openai']).default('claude'),
  PWT_MS_AI_API_KEY: z.string().min(1), PWT_MS_AI_MODEL: z.string().default('claude-sonnet-4-6'),
  PWT_MS_KEYCLOAK_JWKS_URI: z.string().url(), PWT_MS_KEYCLOAK_ISSUER: z.string().url(),
  PWT_MS_KEYCLOAK_AUDIENCE: z.string().default('account'),
  PWT_MS_CORS_ORIGINS: z.string().default(''),
  PWT_MS_INTERNAL_AUTH_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PWT_MS_DB_SSL: z.string().optional(),
  PWT_MS_DB_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
});
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (config) => { const r = EnvSchema.safeParse(config); if (!r.success) throw new Error(r.error.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join(', ')); return r.data; } }),
    AuthGuardModule,
    HealthModule,
    LoggerModule,
    MetricsModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('PWT_MS_DB_HOST'), port: config.get<number>('PWT_MS_DB_PORT'),
        username: config.get<string>('PWT_MS_DB_USER'), password: config.get<string>('PWT_MS_DB_PASS'),
        database: config.get<string>('PWT_MS_DB_NAME'),
        entities: [TroubleshootSessionEntity, KnownIssueEntity], synchronize: false,
        ssl: config.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: config.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
        retryAttempts: 10,
        retryDelay: 3000,
        logging: config.get('NODE_ENV') === 'development',
      }),
    }),
    InternalAuthModule,
    NfThrottlerModule,
    TroubleshootModule,
  ],
})
export class AppModule {}
