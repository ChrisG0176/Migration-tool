import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddValidationProbeConfig1796572800000 implements MigrationInterface {
  name = 'AddValidationProbeConfig1796572800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "migration_validations" ADD COLUMN "probeConfig" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN IF EXISTS "probeConfig"`);
  }
}
