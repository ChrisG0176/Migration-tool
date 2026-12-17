import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnership1796486400000 implements MigrationInterface {
  name = 'AddTenantOwnership1796486400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "risk_assessments" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_risk_assessments_tenantId" ON "risk_assessments" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_risk_assessments_tenantId"');
    await queryRunner.query('ALTER TABLE "risk_assessments" DROP COLUMN IF EXISTS "tenantId"');
  }
}
