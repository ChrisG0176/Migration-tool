import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInventoryTenant1795046400000 implements MigrationInterface {
  name = 'AddInventoryTenant1795046400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_hosts" ADD "tenantId" character varying(128)');
    await queryRunner.query('CREATE INDEX "IDX_hyperv_hosts_tenantId" ON "hyperv_hosts" ("tenantId")');
    await queryRunner.query('ALTER TABLE "standalone_servers" ADD "tenantId" character varying(128)');
    await queryRunner.query('CREATE INDEX "IDX_standalone_servers_tenantId" ON "standalone_servers" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_standalone_servers_tenantId"');
    await queryRunner.query('ALTER TABLE "standalone_servers" DROP COLUMN "tenantId"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_hyperv_hosts_tenantId"');
    await queryRunner.query('ALTER TABLE "hyperv_hosts" DROP COLUMN "tenantId"');
  }
}
