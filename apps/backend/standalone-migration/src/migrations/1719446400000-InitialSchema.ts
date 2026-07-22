import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "standalone_migration_plans" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "sourceServerId" VARCHAR NOT NULL,
        "targetType" VARCHAR NOT NULL DEFAULT 'hyperv',
        "targetSpec" JSONB NOT NULL DEFAULT '{}',
        "rolesToMigrate" JSONB NOT NULL DEFAULT '[]',
        "applicationsToMigrate" JSONB NOT NULL DEFAULT '[]',
        "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
        "bandwidthRequiredMbps" DECIMAL(10,2),
        "storageRequiredGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "networkMapping" JSONB NOT NULL DEFAULT '[]',
        "validationChecks" JSONB NOT NULL DEFAULT '[]',
        "rollbackPlan" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_standalone_migration_plans" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_migration_plans_migrationProjectId" ON "standalone_migration_plans" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_migration_plans_status" ON "standalone_migration_plans" ("status")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "standalone_migration_plans"`);
  }
}
