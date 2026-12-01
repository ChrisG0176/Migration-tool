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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_acceptances_migrationPlanId"`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" DROP COLUMN IF EXISTS "validationPhase"`);
    await queryRunner.query(`ALTER TABLE "validation_acceptances" DROP COLUMN IF EXISTS "migrationPlanId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_migration_validations_migrationPlanId"`);
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "validationPhase"`);
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "migrationPlanId"`);
  }
}
