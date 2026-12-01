import { MigrationInterface, QueryRunner } from 'typeorm';

export class BindValidationsToPlans1796313600000 implements MigrationInterface {
  name = 'BindValidationsToPlans1796313600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "migration_validations" ADD COLUMN "migrationPlanId" character varying`);
    await queryRunner.query(`ALTER TABLE "migration_validations" ADD COLUMN "validationPhase" character varying`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_validations_migrationPlanId" ON "migration_validations" ("migrationPlanId")`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" ADD COLUMN "migrationPlanId" character varying`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" ADD COLUMN "validationPhase" character varying`);
    await queryRunner.query(`CREATE INDEX "IDX_validation_acceptances_migrationPlanId" ON "validation_acceptances" ("migrationPlanId")`);
    await queryRunner.query(`ALTER TABLE "migration_validations" ADD COLUMN "executionId" character varying`);
    await queryRunner.query(`CREATE TABLE "validation_execution_evidence" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "migrationProjectId" character varying NOT NULL, "migrationPlanId" character varying NOT NULL, "executionId" character varying NOT NULL, "validationId" uuid NOT NULL, "validationPhase" character varying NOT NULL, "status" character varying NOT NULL, "result" text, "evidence" jsonb NOT NULL, "observedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_validation_execution_evidence_id" PRIMARY KEY ("id"), CONSTRAINT "UQ_validation_execution_evidence_execution_check_phase" UNIQUE ("executionId", "validationId", "validationPhase"))`);
    await queryRunner.query(`CREATE INDEX "IDX_validation_execution_evidence_project" ON "validation_execution_evidence" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_validation_execution_evidence_plan" ON "validation_execution_evidence" ("migrationPlanId")`);
    await queryRunner.query(`CREATE INDEX "IDX_validation_execution_evidence_execution" ON "validation_execution_evidence" ("executionId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_acceptances_migrationPlanId"`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" DROP COLUMN IF EXISTS "validationPhase"`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" DROP COLUMN IF EXISTS "migrationPlanId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_migration_validations_migrationPlanId"`);
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "validationPhase"`);
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "migrationPlanId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_execution_evidence_execution"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_execution_evidence_plan"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_execution_evidence_project"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "validation_execution_evidence"`);
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "executionId"`);
  }
}
