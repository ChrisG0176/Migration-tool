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
import { AuthModule } from './auth/auth.module';
import { UserProfileEntity } from './auth/entities/user-profile.entity';

const EnvSchema = z.object({
  PWT_MS_AUTH_PORT: z.coerce.number().default(3112),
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
type EnvConfig = z.infer<typeof EnvSchema>;

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: (config) => { const r = EnvSchema.safeParse(config); if (!r.success) throw new Error(`Invalid environment:\n${r.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`); return r.data; } }),
    AuthGuardModule,
    HealthModule,
    LoggerModule,
    MetricsModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule], inject: [ConfigService],
      useFactory: (cfg: ConfigService<EnvConfig>) => ({
        type: 'postgres',
        host: cfg.get('PWT_MS_DB_HOST'), port: cfg.get('PWT_MS_DB_PORT'),
        username: cfg.get('PWT_MS_DB_USER'), password: cfg.get('PWT_MS_DB_PASS'),
        database: cfg.get('PWT_MS_DB_NAME'),
        entities: [UserProfileEntity], synchronize: false,
        ssl: cfg.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: cfg.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
        retryAttempts: 10,
        retryDelay: 3000,
        logging: cfg.get('NODE_ENV') === 'development',
      }),
    }),
    InternalAuthModule,
    NfThrottlerModule,
    AuthModule,
  ],
})
export class AppModule {}
