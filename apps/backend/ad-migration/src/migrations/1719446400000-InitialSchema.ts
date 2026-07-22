import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "ad_migrations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "sourceOu" VARCHAR,
        "targetDomain" VARCHAR,
        "usersCount" INTEGER NOT NULL DEFAULT 0,
        "groupsCount" INTEGER NOT NULL DEFAULT 0,
        "computersCount" INTEGER NOT NULL DEFAULT 0,
        "gpoPoliciesCount" INTEGER NOT NULL DEFAULT 0,
        "notes" TEXT,
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_ad_migrations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_ad_migrations_status" ON "ad_migrations" ("status")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "ad_migrations"`);
  }
}
