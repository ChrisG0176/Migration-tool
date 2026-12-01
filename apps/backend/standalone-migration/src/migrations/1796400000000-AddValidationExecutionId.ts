import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddValidationExecutionId1796400000000 implements MigrationInterface {
  name = 'AddValidationExecutionId1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "standalone_migration_plans" ADD COLUMN "executionId" character varying`);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_migration_plans_executionId" ON "standalone_migration_plans" ("executionId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_standalone_migration_plans_executionId"`);
    await queryRunner.query(`ALTER TABLE "standalone_migration_plans" DROP COLUMN IF EXISTS "executionId"`);
  }
}
