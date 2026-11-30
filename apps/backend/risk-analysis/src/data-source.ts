import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { RiskAssessmentEntity } from './risk-analysis/entities/risk-assessment.entity';
import { AssessmentFindingEntity } from './risk-analysis/entities/assessment-finding.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [RiskAssessmentEntity, AssessmentFindingEntity],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_risk_analysis',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
