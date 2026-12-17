import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnership1796486400000 implements MigrationInterface {
  name = 'AddTenantOwnership1796486400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "standalone_migration_plans" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_standalone_migration_plans_tenantId" ON "standalone_migration_plans" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_standalone_migration_plans_tenantId"');
    await queryRunner.query('ALTER TABLE "standalone_migration_plans" DROP COLUMN IF EXISTS "tenantId"');
  }
}
