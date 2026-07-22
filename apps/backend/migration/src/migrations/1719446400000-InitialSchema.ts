import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "migration_waves" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "waveNumber" INTEGER NOT NULL,
        "name" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "plannedCutover" TIMESTAMPTZ,
        "actualCutover" TIMESTAMPTZ,
        "assignedEngineerId" VARCHAR,
        "rollbackSteps" JSONB NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_waves" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_waves_projectId" ON "migration_waves" ("projectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_waves_status" ON "migration_waves" ("status")`);
    await queryRunner.query(`
      CREATE TABLE "wave_assets" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "waveId" VARCHAR NOT NULL,
        "assetId" VARCHAR NOT NULL,
        "migrationStatus" VARCHAR NOT NULL DEFAULT 'planned',
        "preCheckResults" JSONB NOT NULL DEFAULT '[]',
        "postCheckResults" JSONB NOT NULL DEFAULT '[]',
        "notes" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_wave_assets" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_wave_assets_waveId" ON "wave_assets" ("waveId")`);
    await queryRunner.query(`
      CREATE TABLE "checklist_items" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "waveId" VARCHAR NOT NULL,
        "assetId" VARCHAR NOT NULL,
        "check" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "notes" TEXT,
        "completedBy" VARCHAR,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_checklist_items" PRIMARY KEY ("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "checklist_items"`);
    await queryRunner.query(`DROP TABLE "wave_assets"`);
    await queryRunner.query(`DROP TABLE "migration_waves"`);
  }
}
