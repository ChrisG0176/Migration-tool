import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMigrationProjectTenant1794873600000 implements MigrationInterface {
  name = 'AddMigrationProjectTenant1794873600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "migration_projects" ADD "tenantId" character varying');
    await queryRunner.query('CREATE INDEX "IDX_migration_projects_tenantId" ON "migration_projects" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_migration_projects_tenantId"');
    await queryRunner.query('ALTER TABLE "migration_projects" DROP COLUMN "tenantId"');
  }
}
