import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEnginePersistence1796048400000 implements MigrationInterface {
  name = 'AddEnginePersistence1796048400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "hyperv_migration_plans" ADD COLUMN "engineState" VARCHAR NOT NULL DEFAULT 'awaiting-approval'`);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_migration_plans_engineState" ON "hyperv_migration_plans" ("engineState")`);
    await queryRunner.query(`
      CREATE TABLE "migration_steps" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "planId" UUID NOT NULL,
        "ordinal" INTEGER NOT NULL,
        "kind" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "attempt" INTEGER NOT NULL DEFAULT 0,
        "checkpoint" JSONB,
        "evidence" JSONB,
        "error" TEXT,
        CONSTRAINT "PK_migration_steps" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_hyperv_migration_steps_plan_ordinal" UNIQUE ("planId", "ordinal"),
        CONSTRAINT "FK_migration_steps_plan" FOREIGN KEY ("planId") REFERENCES "hyperv_migration_plans"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_steps_planId" ON "migration_steps" ("planId")`);
    await queryRunner.query(`
      CREATE TABLE "plan_approvals" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "planId" UUID NOT NULL,
        "approverId" VARCHAR NOT NULL,
        "role" VARCHAR NOT NULL,
        "approvedAt" TIMESTAMPTZ NOT NULL,
        "planHash" VARCHAR NOT NULL,
        CONSTRAINT "PK_plan_approvals" PRIMARY KEY ("id"),
        CONSTRAINT "FK_plan_approvals_plan" FOREIGN KEY ("planId") REFERENCES "hyperv_migration_plans"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_plan_approvals_planId" ON "plan_approvals" ("planId")`);
    await queryRunner.query(`
      CREATE TABLE "plan_events" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "planId" UUID NOT NULL,
        "fromState" VARCHAR,
        "toState" VARCHAR NOT NULL,
        "eventType" VARCHAR NOT NULL,
        "actorId" VARCHAR,
        "details" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_plan_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_plan_events_plan" FOREIGN KEY ("planId") REFERENCES "hyperv_migration_plans"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_plan_events_planId" ON "plan_events" ("planId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "plan_events"`);
    await queryRunner.query(`DROP TABLE "plan_approvals"`);
    await queryRunner.query(`DROP TABLE "migration_steps"`);
    await queryRunner.query(`DROP INDEX "IDX_hyperv_migration_plans_engineState"`);
    await queryRunner.query(`ALTER TABLE "hyperv_migration_plans" DROP COLUMN "engineState"`);
  }
}
