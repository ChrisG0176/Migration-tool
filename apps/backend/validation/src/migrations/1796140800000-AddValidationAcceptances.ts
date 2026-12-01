import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddValidationAcceptances1796140800000 implements MigrationInterface {
  name = 'AddValidationAcceptances1796140800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "validation_acceptances" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" character varying NOT NULL,
        "actorId" character varying NOT NULL,
        "evidence" jsonb NOT NULL,
        "acceptedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_validation_acceptances_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_validation_acceptances_project" ON "validation_acceptances" ("migrationProjectId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_validation_acceptances_project"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "validation_acceptances"`);
  }
}
