import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { z } from 'zod';
import { AuthGuardModule } from '@pwt-ms/auth-guard';
import { HealthModule } from '@pwt-ms/health';
import { LoggerModule } from '@pwt-ms/logger';
import { MetricsModule } from '@pwt-ms/metrics';
import { NfThrottlerModule } from '@pwt-ms/throttler';
import { InternalAuthModule } from '@pwt-ms/internal-auth';
import { AuditModule, HttpAuditSink } from '@pwt-ms/audit';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { StandaloneMigrationModule } from './standalone-migration/standalone-migration.module';
import { StandaloneMigrationPlanEntity } from './standalone-migration/entities/standalone-migration-plan.entity';
import { MigrationStepEntity } from './standalone-migration/entities/migration-step.entity';
import { PlanApprovalEntity } from './standalone-migration/entities/plan-approval.entity';
import { PlanEventEntity } from './standalone-migration/entities/plan-event.entity';

const EnvSchema = z.object({
  PWT_MS_DB_HOST: z.string(), PWT_MS_DB_PORT: z.coerce.number().default(5432),
  PWT_MS_DB_NAME: z.string(), PWT_MS_DB_USER: z.string(), PWT_MS_DB_PASS: z.string(),
  PWT_MS_KEYCLOAK_JWKS_URI: z.string().url(), PWT_MS_KEYCLOAK_ISSUER: z.string().url(),
  PWT_MS_KEYCLOAK_AUDIENCE: z.string().default('account'),
  PWT_MS_REDIS_URL: z.string().default('redis://localhost:6379/0'),
  PWT_MS_STANDALONE_MIGRATION_PORT: z.coerce.number().default(3114),
  PWT_MS_CORS_ORIGINS: z.string().default(''),
  PWT_MS_INTERNAL_AUTH_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PWT_MS_DB_SSL: z.string().optional(),
  PWT_MS_DB_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
});
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (env) => EnvSchema.parse(env) }),
    AuthGuardModule,
    HealthModule,
    LoggerModule,
    MetricsModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (cs: ConfigService) => ({
        type: 'postgres',
        host: cs.get('PWT_MS_DB_HOST'), port: cs.get<number>('PWT_MS_DB_PORT'),
        database: cs.get('PWT_MS_DB_NAME'), username: cs.get('PWT_MS_DB_USER'), password: cs.get('PWT_MS_DB_PASS'),
        entities: [StandaloneMigrationPlanEntity, MigrationStepEntity, PlanApprovalEntity, PlanEventEntity], synchronize: false,
        ssl: cs.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: cs.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
        retryAttempts: 10,
        retryDelay: 3000,
        logging: cs.get('NODE_ENV') === 'development',
      }),
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (cs: ConfigService) => ({ redis: cs.get('PWT_MS_REDIS_URL') }),
    }),
    InternalAuthModule,
    AuditModule.forRootAsync({
      service: 'standalone-migration',
      inject: [InternalServiceClient],
      useFactory: (client: InternalServiceClient) => [new HttpAuditSink(client)],
    }),
    NfThrottlerModule,
    StandaloneMigrationModule,
  ],
})
export class AppModule {}
