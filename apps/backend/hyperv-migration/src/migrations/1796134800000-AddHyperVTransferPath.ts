import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHyperVTransferPath1796134800000 implements MigrationInterface {
  name = 'AddHyperVTransferPath1796134800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_migration_plans" ADD COLUMN "transferPath" VARCHAR');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "hyperv_migration_plans" DROP COLUMN "transferPath"');
  }
}
