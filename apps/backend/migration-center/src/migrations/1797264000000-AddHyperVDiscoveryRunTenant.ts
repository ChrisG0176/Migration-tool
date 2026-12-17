import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHyperVDiscoveryRunTenant1797264000000 implements MigrationInterface {
  name = 'AddHyperVDiscoveryRunTenant1797264000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_discovery_runs" ADD "tenantId" character varying(128)');
    await queryRunner.query('CREATE INDEX "IDX_hyperv_discovery_runs_tenantId" ON "hyperv_discovery_runs" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_hyperv_discovery_runs_tenantId"');
    await queryRunner.query('ALTER TABLE "hyperv_discovery_runs" DROP COLUMN "tenantId"');
  }
}
