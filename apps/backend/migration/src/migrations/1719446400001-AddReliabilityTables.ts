import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReliabilityTables1719446400001 implements MigrationInterface {
  name = 'AddReliabilityTables1719446400001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "idempotency_keys" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "key" VARCHAR NOT NULL,
        "operation" VARCHAR NOT NULL,
        "response" JSONB NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'completed',
        "expiresAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_idempotency_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_idempotency_keys_key" UNIQUE ("key")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_idempotency_keys_key" ON "idempotency_keys" ("key")`);

    await queryRunner.query(`
      CREATE TABLE "migration_progress" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "waveId" VARCHAR NOT NULL,
        "currentStep" INTEGER NOT NULL DEFAULT 0,
        "totalSteps" INTEGER NOT NULL DEFAULT 0,
        "percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
        "currentOperation" VARCHAR,
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "estimatedCompletionAt" TIMESTAMPTZ,
        "status" VARCHAR NOT NULL DEFAULT 'in-progress',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_progress" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_progress_waveId" ON "migration_progress" ("waveId")`);

    await queryRunner.query(`
      CREATE TABLE "migration_locks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "resource" VARCHAR NOT NULL,
        "lockedBy" VARCHAR NOT NULL,
        "expiresAt" TIMESTAMPTZ NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'active',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_locks" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_migration_locks_resource" UNIQUE ("resource")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_locks_resource" ON "migration_locks" ("resource")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "migration_locks"`);
    await queryRunner.query(`DROP TABLE "migration_progress"`);
    await queryRunner.query(`DROP TABLE "idempotency_keys"`);
  }
}
