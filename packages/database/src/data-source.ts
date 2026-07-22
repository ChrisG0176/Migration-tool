import 'dotenv/config';
import { DataSource } from 'typeorm';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env['PWT_MS_DB_HOST'] ?? 'localhost',
  port: Number(process.env['PWT_MS_DB_PORT'] ?? 5432),
  username: process.env['PWT_MS_DB_USER'] ?? 'pwt-migration',
  password: process.env['PWT_MS_DB_PASS'] ?? 'pwt-migration_dev',
  database: process.env['PWT_MS_DB_NAME'] ?? 'pwt-migration',
  synchronize: false,
  logging: process.env['NODE_ENV'] === 'development',
  migrations: ['dist/migrations/*.js'],
  migrationsTableName: 'typeorm_migrations',
});
