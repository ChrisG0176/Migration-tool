import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { TroubleshootSessionEntity } from './troubleshoot/entities/troubleshoot-session.entity';
import { KnownIssueEntity } from './troubleshoot/entities/known-issue.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [TroubleshootSessionEntity, KnownIssueEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_troubleshoot',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
