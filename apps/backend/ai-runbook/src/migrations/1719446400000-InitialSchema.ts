import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "runbooks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "content" TEXT NOT NULL,
        "assetIds" JSONB NOT NULL DEFAULT '[]',
        "aiProvider" VARCHAR NOT NULL DEFAULT 'claude',
        "promptTokens" INTEGER NOT NULL DEFAULT 0,
        "completionTokens" INTEGER NOT NULL DEFAULT 0,
        "status" VARCHAR NOT NULL DEFAULT 'draft',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_runbooks" PRIMARY KEY ("id")
      )
    `);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "runbooks"`);
  }
}
