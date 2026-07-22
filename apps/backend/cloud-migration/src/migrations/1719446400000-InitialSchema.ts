import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "cloud_migrations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "cloudProvider" VARCHAR NOT NULL,
        "migrationStrategy" VARCHAR NOT NULL DEFAULT 'lift-and-shift',
        "resourceGroups" JSONB NOT NULL DEFAULT '[]',
        "estimatedMonthlyCost" DECIMAL(10,2),
        "notes" TEXT,
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_cloud_migrations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_cloud_migrations_status" ON "cloud_migrations" ("status")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "cloud_migrations"`);
  }
}
