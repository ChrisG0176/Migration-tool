import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "migration_plans" (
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
        CONSTRAINT "PK_migration_plans" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_plans_migrationProjectId" ON "migration_plans" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_plans_status" ON "migration_plans" ("status")`);
    await queryRunner.query(`
      CREATE TABLE "ai_recommendations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "type" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "contentMd" TEXT NOT NULL,
        "provider" VARCHAR NOT NULL DEFAULT 'claude',
        "promptTokens" INTEGER NOT NULL DEFAULT 0,
        "completionTokens" INTEGER NOT NULL DEFAULT 0,
        "modelUsed" VARCHAR NOT NULL,
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_ai_recommendations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_ai_recommendations_migrationProjectId" ON "ai_recommendations" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_ai_recommendations_type" ON "ai_recommendations" ("type")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "ai_recommendations"`);
    await queryRunner.query(`DROP TABLE "migration_plans"`);
  }
}
