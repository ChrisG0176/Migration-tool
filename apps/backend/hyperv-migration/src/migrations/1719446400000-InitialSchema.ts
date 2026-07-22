import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "hyperv_migration_plans" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "sourceHostId" VARCHAR NOT NULL,
        "targetHostId" VARCHAR NOT NULL,
        "vmIds" JSONB NOT NULL DEFAULT '[]',
        "method" VARCHAR NOT NULL DEFAULT 'live-migration',
        "scheduledStart" TIMESTAMPTZ,
        "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
        "storageMapping" JSONB NOT NULL DEFAULT '[]',
        "networkMapping" JSONB NOT NULL DEFAULT '[]',
        "validationChecks" JSONB NOT NULL DEFAULT '[]',
        "rollbackPlan" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_migration_plans" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_migration_plans_migrationProjectId" ON "hyperv_migration_plans" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_migration_plans_status" ON "hyperv_migration_plans" ("status")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "hyperv_migration_plans"`);
  }
}
