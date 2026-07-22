import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "assets" (
        "id"              UUID              NOT NULL DEFAULT uuid_generate_v4(),
        "projectId"       VARCHAR           NOT NULL,
        "hostname"        VARCHAR           NOT NULL,
        "ipAddress"       VARCHAR           NOT NULL,
        "macAddress"      VARCHAR,
        "assetType"       VARCHAR           NOT NULL,
        "discoverySource" VARCHAR           NOT NULL,
        "metadata"        JSONB             NOT NULL DEFAULT '{}',
        "tags"            JSONB             NOT NULL DEFAULT '[]',
        "createdAt"       TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
        "updatedAt"       TIMESTAMPTZ       NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_assets" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_assets_projectId" ON "assets" ("projectId")`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_assets_projectId"`);
    await queryRunner.query(`DROP TABLE "assets"`);
  }
}
