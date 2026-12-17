import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnership1797004800000 implements MigrationInterface {
  name = 'AddTenantOwnership1797004800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "dependency_graphs" ADD COLUMN "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_dependency_graphs_tenantId" ON "dependency_graphs" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_dependency_graphs_tenantId"');
    await queryRunner.query('ALTER TABLE "dependency_graphs" DROP COLUMN IF EXISTS "tenantId"');
  }
}
