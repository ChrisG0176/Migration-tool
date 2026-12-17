import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnership1796486400000 implements MigrationInterface {
  name = 'AddTenantOwnership1796486400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "migration_validations" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_migration_validations_tenantId" ON "migration_validations" ("tenantId")');
    await queryRunner.query('ALTER TABLE "validation_acceptances" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_validation_acceptances_tenantId" ON "validation_acceptances" ("tenantId")');
    await queryRunner.query('ALTER TABLE "validation_execution_evidence" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_validation_execution_evidence_tenantId" ON "validation_execution_evidence" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_validation_execution_evidence_tenantId"');
    await queryRunner.query('ALTER TABLE "validation_execution_evidence" DROP COLUMN IF EXISTS "tenantId"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_validation_acceptances_tenantId"');
    await queryRunner.query('ALTER TABLE "validation_acceptances" DROP COLUMN IF EXISTS "tenantId"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_migration_validations_tenantId"');
    await queryRunner.query('ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "tenantId"');
  }
}
