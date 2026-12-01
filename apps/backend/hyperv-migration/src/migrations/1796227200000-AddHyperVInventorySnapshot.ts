import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHyperVInventorySnapshot1796227200000 implements MigrationInterface {
  name = 'AddHyperVInventorySnapshot1796227200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_migration_plans" ADD COLUMN "inventorySnapshot" JSONB');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_migration_plans" DROP COLUMN "inventorySnapshot"');
  }
}
