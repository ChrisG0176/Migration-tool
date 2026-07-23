import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { WaveEntity } from './migration/entities/wave.entity';
import { WaveAssetEntity } from './migration/entities/wave-asset.entity';
import { ChecklistItemEntity } from './migration/entities/checklist-item.entity';
import { IdempotencyKeyEntity } from './migration/entities/idempotency-key.entity';
import { MigrationProgressEntity } from './migration/entities/migration-progress.entity';
import { MigrationLockEntity } from './migration/entities/migration-lock.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? '5432'),
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
  username: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? '',
  entities: [
    WaveEntity,
    WaveAssetEntity,
    ChecklistItemEntity,
    IdempotencyKeyEntity,
    MigrationProgressEntity,
    MigrationLockEntity,
  ],
  migrations: ['src/migrations/**/*.ts'],
  migrationsTableName: 'typeorm_migrations_migration',
  synchronize: false,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});
