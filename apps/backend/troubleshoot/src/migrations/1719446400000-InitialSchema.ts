import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "troubleshoot_sessions" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "description" TEXT,
        "assetIds" JSONB NOT NULL DEFAULT '[]',
        "messages" JSONB NOT NULL DEFAULT '[]',
        "resolution" TEXT,
        "status" VARCHAR NOT NULL DEFAULT 'open',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_troubleshoot_sessions" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "known_issues" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "symptom" TEXT NOT NULL,
        "resolution" TEXT NOT NULL,
        "affectedAssetTypes" JSONB NOT NULL DEFAULT '[]',
        "tags" JSONB NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_known_issues" PRIMARY KEY ("id")
      )
    `);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "known_issues"`);
    await queryRunner.query(`DROP TABLE "troubleshoot_sessions"`);
  }
}
