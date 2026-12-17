import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddStandaloneDiscoveryRunTenant1797350400000 implements MigrationInterface {
  name = 'AddStandaloneDiscoveryRunTenant1797350400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "standalone_discovery_runs" ADD "tenantId" character varying(128)');
    await queryRunner.query('CREATE INDEX "IDX_standalone_discovery_runs_tenantId" ON "standalone_discovery_runs" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_standalone_discovery_runs_tenantId"');
    await queryRunner.query('ALTER TABLE "standalone_discovery_runs" DROP COLUMN "tenantId"');
  }
}
