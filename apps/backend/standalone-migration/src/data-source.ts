import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { StandaloneMigrationPlanEntity } from './standalone-migration/entities/standalone-migration-plan.entity';
import { MigrationStepEntity } from './standalone-migration/entities/migration-step.entity';
import { PlanApprovalEntity } from './standalone-migration/entities/plan-approval.entity';
import { PlanEventEntity } from './standalone-migration/entities/plan-event.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [StandaloneMigrationPlanEntity, MigrationStepEntity, PlanApprovalEntity, PlanEventEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_standalone_migration',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
