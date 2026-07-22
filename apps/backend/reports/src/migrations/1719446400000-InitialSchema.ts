import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "reports" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "reportType" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "content" TEXT NOT NULL,
        "exportUrl" VARCHAR,
        "format" VARCHAR NOT NULL DEFAULT 'markdown',
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_reports" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_reports_reportType" ON "reports" ("reportType")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "reports"`);
  }
}
