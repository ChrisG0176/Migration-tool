import 'reflect-metadata';
import { DataSource } from 'typeorm';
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

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [MigrationProjectEntity, MigrationPhaseEntity, MigrationTaskEntity, MigrationCheckpointEntity, MigrationRollbackEntity, HyperVHostEntity, HyperVVMEntity, HyperVClusterEntity, HyperVSwitchEntity, HyperVVmDiskEntity, HyperVVmNicEntity, HyperVDiscoveryRunEntity, StandaloneServerEntity, StandaloneDiscoveryRunEntity, ActivityLogEntity, ManagedCredentialEntity, AuditEventEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_migration_center',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
