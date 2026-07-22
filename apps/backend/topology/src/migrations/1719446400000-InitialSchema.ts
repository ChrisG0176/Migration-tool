import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "topology_snapshots" (
        "id"           UUID        NOT NULL DEFAULT uuid_generate_v4(),
        "projectId"    VARCHAR     NOT NULL,
        "label"        VARCHAR     NOT NULL,
        "graphData"    JSONB       NOT NULL DEFAULT '{}',
        "snapshotType" VARCHAR     NOT NULL DEFAULT 'checkpoint',
        "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_topology_snapshots" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_topology_snapshots_projectId" ON "topology_snapshots" ("projectId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_topology_snapshots_projectId"`);
    await queryRunner.query(`DROP TABLE "topology_snapshots"`);
  }
}
