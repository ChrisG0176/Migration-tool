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
import { RunbookEntity } from './ai-runbook/entities/runbook.entity';
import { AiRunbookModule } from './ai-runbook/ai-runbook.module';

const EnvSchema = z.object({
  PWT_MS_AI_RUNBOOK_PORT: z.coerce.number().default(3109),
  PWT_MS_DB_HOST: z.string().min(1), PWT_MS_DB_PORT: z.coerce.number().default(5432),
  PWT_MS_DB_USER: z.string().min(1), PWT_MS_DB_PASS: z.string().min(1), PWT_MS_DB_NAME: z.string().min(1),
  PWT_MS_AI_PROVIDER: z.enum(['claude', 'openai', 'ollama', 'azure-openai']).default('claude'),
  PWT_MS_AI_API_KEY: z.string().optional(), PWT_MS_AI_MODEL: z.string().default('claude-sonnet-4-6'),
  PWT_MS_KEYCLOAK_JWKS_URI: z.string().url(), PWT_MS_KEYCLOAK_ISSUER: z.string().url(),
  PWT_MS_KEYCLOAK_AUDIENCE: z.string().default('account'),
  PWT_MS_CORS_ORIGINS: z.string().default(''),
  PWT_MS_INTERNAL_AUTH_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PWT_MS_DB_SSL: z.string().optional(),
  PWT_MS_DB_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
});
export type EnvConfig = z.infer<typeof EnvSchema>;
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (config) => { const r = EnvSchema.safeParse(config); if (!r.success) throw new Error(r.error.toString()); return r.data; } }),
    AuthGuardModule,
    HealthModule,
    LoggerModule,
    MetricsModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig>) => ({
        type: 'postgres',
        host: config.get('PWT_MS_DB_HOST'), port: config.get('PWT_MS_DB_PORT'),
        username: config.get('PWT_MS_DB_USER'), password: config.get('PWT_MS_DB_PASS'),
        database: config.get('PWT_MS_DB_NAME'),
        entities: [RunbookEntity], synchronize: false,
        ssl: config.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: config.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
        retryAttempts: 10,
        retryDelay: 3000,
        logging: config.get('NODE_ENV') === 'development',
      }),
    }),
    InternalAuthModule,
    NfThrottlerModule,
    AiRunbookModule,
  ],
})
export class AppModule {}
