import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { HyperVMigrationPlanEntity } from './hyperv-migration/entities/hyperv-migration-plan.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [HyperVMigrationPlanEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_hyperv_migration',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
