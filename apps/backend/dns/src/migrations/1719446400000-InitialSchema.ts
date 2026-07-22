import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "dns_zones" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "zoneName" VARCHAR NOT NULL,
        "provider" VARCHAR NOT NULL,
        "sourceRecords" JSONB NOT NULL DEFAULT '[]',
        "targetRecords" JSONB NOT NULL DEFAULT '[]',
        "ttlOriginal" INTEGER,
        "ttlReduced" INTEGER,
        "status" VARCHAR NOT NULL DEFAULT 'imported',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_dns_zones" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_dns_zones_projectId" ON "dns_zones" ("projectId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "dns_zones"`);
  }
}
