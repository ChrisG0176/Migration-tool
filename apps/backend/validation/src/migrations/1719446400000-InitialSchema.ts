import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "migration_validations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "taskId" VARCHAR,
        "validationType" VARCHAR NOT NULL,
        "description" TEXT NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "result" TEXT,
        "expectedValue" TEXT,
        "actualValue" TEXT,
        "runAt" TIMESTAMPTZ,
        "durationMs" INTEGER,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_validations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_validations_migrationProjectId" ON "migration_validations" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_validations_status" ON "migration_validations" ("status")`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "migration_validations"`);
  }
}
