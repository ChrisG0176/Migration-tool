import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantOwnershipToProjectChildren1797177600000 implements MigrationInterface {
  name = 'AddTenantOwnershipToProjectChildren1797177600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['migration_phases', 'migration_tasks', 'migration_checkpoints', 'migration_rollbacks', 'activity_log']) {
      await queryRunner.query(`ALTER TABLE "${table}" ADD COLUMN "tenantId" character varying`);
      await queryRunner.query(`CREATE INDEX "IDX_${table}_tenantId" ON "${table}" ("tenantId")`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['activity_log', 'migration_rollbacks', 'migration_checkpoints', 'migration_tasks', 'migration_phases']) {
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_${table}_tenantId"`);
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "tenantId"`);
    }
  }
}
