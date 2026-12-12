import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddManagedCredentialTenant1794960000000 implements MigrationInterface {
  name = 'AddManagedCredentialTenant1794960000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "managed_credentials" ADD "tenantId" character varying(128)');
    await queryRunner.query('CREATE INDEX "IDX_managed_credentials_tenantId" ON "managed_credentials" ("tenantId")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_managed_credentials_tenantId"');
    await queryRunner.query('ALTER TABLE "managed_credentials" DROP COLUMN "tenantId"');
  }
}
