import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssessmentFindings1796044800000 implements MigrationInterface {
  name = 'AddAssessmentFindings1796044800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "assessment_findings" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "assessmentId" UUID NOT NULL,
        "ruleId" VARCHAR NOT NULL,
        "ruleVersion" INTEGER NOT NULL,
        "result" VARCHAR NOT NULL,
        "severity" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "explanation" TEXT NOT NULL,
        "evidence" JSONB NOT NULL,
        "correctiveActions" JSONB NOT NULL,
        "ref" VARCHAR,
        CONSTRAINT "PK_assessment_findings" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assessment_findings_assessment" FOREIGN KEY ("assessmentId") REFERENCES "risk_assessments"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_assessment_findings_assessmentId" ON "assessment_findings" ("assessmentId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "assessment_findings"`);
  }
}
