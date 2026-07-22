import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "risk_assessments" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "overallScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
        "overallLevel" VARCHAR NOT NULL DEFAULT 'low',
        "factors" JSONB NOT NULL DEFAULT '[]',
        "criticalBlockers" JSONB NOT NULL DEFAULT '[]',
        "recommendations" JSONB NOT NULL DEFAULT '[]',
        "complexityScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
        "estimatedDowntimeMinutes" INTEGER NOT NULL DEFAULT 0,
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "generatedBy" VARCHAR NOT NULL DEFAULT 'claude',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_risk_assessments" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_risk_assessments_migrationProjectId" ON "risk_assessments" ("migrationProjectId")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "risk_assessments"`);
  }
}
