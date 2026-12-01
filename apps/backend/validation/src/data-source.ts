import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { MigrationValidationEntity } from './validation/entities/migration-validation.entity';
import { ValidationAcceptanceEntity } from './validation/entities/validation-acceptance.entity';
import { ValidationExecutionEvidenceEntity } from './validation/entities/validation-execution-evidence.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [MigrationValidationEntity, ValidationAcceptanceEntity, ValidationExecutionEvidenceEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_validation',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
