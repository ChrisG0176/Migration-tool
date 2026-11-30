import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddValidationEvidence1796052000000 implements MigrationInterface {
  name = 'AddValidationEvidence1796052000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "migration_validations" ADD COLUMN "evidence" JSONB`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "migration_validations" DROP COLUMN "evidence"`);
  }
}
