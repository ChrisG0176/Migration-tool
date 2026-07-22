import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "install_wizards" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "softwareName" VARCHAR NOT NULL,
        "version" VARCHAR,
        "targetOs" VARCHAR NOT NULL DEFAULT 'windows',
        "steps" JSONB NOT NULL DEFAULT '[]',
        "currentStep" INTEGER NOT NULL DEFAULT 0,
        "status" VARCHAR NOT NULL DEFAULT 'not-started',
        "exportUrl" VARCHAR,
        "completedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_install_wizards" PRIMARY KEY ("id")
      )
    `);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "install_wizards"`);
  }
}
