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
import { AuditModule } from '@pwt-ms/audit';
import { MigrationProjectModule } from './migration-project/migration-project.module';
import { HyperVInventoryModule } from './hyperv-inventory/hyperv-inventory.module';
import { StandaloneInventoryModule } from './standalone-inventory/standalone-inventory.module';
import { CredentialsModule } from './credentials/credentials.module';
import { AuditEventsModule } from './audit/audit-events.module';
import { RepositoryAuditSink } from './audit/repository-audit.sink';
import { MigrationProjectEntity } from './migration-project/entities/migration-project.entity';
import { MigrationPhaseEntity } from './migration-project/entities/migration-phase.entity';
import { MigrationTaskEntity } from './migration-project/entities/migration-task.entity';
import { MigrationCheckpointEntity } from './migration-project/entities/migration-checkpoint.entity';
import { MigrationRollbackEntity } from './migration-project/entities/migration-rollback.entity';
import { HyperVHostEntity } from './hyperv-inventory/entities/hyperv-host.entity';
import { HyperVVMEntity } from './hyperv-inventory/entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './hyperv-inventory/entities/hyperv-cluster.entity';
import { HyperVSwitchEntity } from './hyperv-inventory/entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from './hyperv-inventory/entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from './hyperv-inventory/entities/hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from './hyperv-inventory/entities/hyperv-discovery-run.entity';
import { StandaloneServerEntity } from './standalone-inventory/entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from './standalone-inventory/entities/standalone-discovery-run.entity';
import { ActivityLogEntity } from './migration-project/entities/activity-log.entity';
import { ManagedCredentialEntity } from './credentials/entities/managed-credential.entity';
import { AuditEventEntity } from './audit/entities/audit-event.entity';
import { QueueOperationsModule } from './queue-operations/queue-operations.module';

const EnvSchema = z.object({
  PWT_MS_DB_HOST: z.string(), PWT_MS_DB_PORT: z.coerce.number().default(5432),
  PWT_MS_DB_NAME: z.string(), PWT_MS_DB_USER: z.string(), PWT_MS_DB_PASS: z.string(),
  PWT_MS_KEYCLOAK_JWKS_URI: z.string().url(), PWT_MS_KEYCLOAK_ISSUER: z.string().url(),
  PWT_MS_KEYCLOAK_AUDIENCE: z.string().default('account'),
  PWT_MS_REDIS_URL: z.string().default('redis://localhost:6379/0'),
  PWT_MS_MIGRATION_CENTER_PORT: z.coerce.number().default(3119),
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
        entities: [
          MigrationProjectEntity, MigrationPhaseEntity, MigrationTaskEntity,
          MigrationCheckpointEntity, MigrationRollbackEntity,
          HyperVHostEntity, HyperVVMEntity, HyperVClusterEntity,
          HyperVSwitchEntity, HyperVVmDiskEntity, HyperVVmNicEntity, HyperVDiscoveryRunEntity,
          StandaloneServerEntity, StandaloneDiscoveryRunEntity, ActivityLogEntity,
          ManagedCredentialEntity, AuditEventEntity,
        ],
        synchronize: false,
        ssl: cs.get('PWT_MS_DB_SSL') === 'true' ? { rejectUnauthorized: cs.get('PWT_MS_DB_SSL_REJECT_UNAUTHORIZED') !== 'false' } : false,
        extra: { max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 },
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
    NfThrottlerModule,
    // M0-06: audit trail = LoggerSink (Loki) + RepositoryAuditSink (audit_events table).
    AuditModule.forRootAsync({
      service: 'migration-center',
      imports: [AuditEventsModule],
      inject: [RepositoryAuditSink],
      useFactory: (repositorySink: RepositoryAuditSink) => [repositorySink],
    }),
    AuditEventsModule,
    CredentialsModule,
    MigrationProjectModule, HyperVInventoryModule, StandaloneInventoryModule, QueueOperationsModule,
  ],
})
export class AppModule {}
