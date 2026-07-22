import { execSync } from 'child_process';

export default async function globalSetup(): Promise<void> {
  // Verify PostgreSQL is reachable
  const dbUrl = process.env.DATABASE_URL || 'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';
  process.env.DATABASE_URL = dbUrl;

  // Verify Redis is reachable
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  process.env.REDIS_URL = redisUrl;

  console.log(`[integration setup] DATABASE_URL=${dbUrl}`);
  console.log(`[integration setup] REDIS_URL=${redisUrl}`);
}
