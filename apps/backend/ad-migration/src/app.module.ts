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
import { AdMigrationModule } from './ad-migration/ad-migration.module';
import { AdMigrationEntity } from './ad-migration/entities/ad-migration.entity';

const EnvSchema = z.object({
  PWT_MS_AD_MIGRATION_PORT: z.coerce.number().default(3105),
  PWT_MS_DB_HOST: z.string().min(1), PWT_MS_DB_PORT: z.coerce.number().default(5432),
  PWT_MS_DB_USER: z.string().min(1), PWT_MS_DB_PASS: z.string().min(1), PWT_MS_DB_NAME: z.string().min(1),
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
    ConfigModule.forRoot({ isGlobal: true, validate: (config) => EnvSchema.parse(config) }),
    AuthGuardModule,
    HealthModule,
    LoggerModule,
    MetricsModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        type: 'postgres',
        host: cfg.get<string>('PWT_MS_DB_HOST'), port: cfg.get<number>('PWT_MS_DB_PORT'),
        username: cfg.get<string>('PWT_MS_DB_USER'), password: cfg.get<string>('PWT_MS_DB_PASS'),
        database: cfg.get<string>('PWT_MS_DB_NAME'),
        entities: [AdMigrationEntity], synchronize: false,
        ssl: cfg.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: cfg.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
        retryAttempts: 10,
        retryDelay: 3000,
        logging: cfg.get('NODE_ENV') === 'development',
      }),
    }),
    InternalAuthModule,
    NfThrottlerModule,
    AdMigrationModule,
  ],
})
export class AppModule {}
