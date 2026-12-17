import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnership1797091200000 implements MigrationInterface {
  name = 'AddTenantOwnership1797091200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "migration_plans" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_migration_plans_tenantId" ON "migration_plans" ("tenantId")');
    await queryRunner.query('ALTER TABLE "ai_recommendations" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_ai_recommendations_tenantId" ON "ai_recommendations" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_ai_recommendations_tenantId"');
    await queryRunner.query('ALTER TABLE "ai_recommendations" DROP COLUMN IF EXISTS "tenantId"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_migration_plans_tenantId"');
    await queryRunner.query('ALTER TABLE "migration_plans" DROP COLUMN IF EXISTS "tenantId"');
  }
}
