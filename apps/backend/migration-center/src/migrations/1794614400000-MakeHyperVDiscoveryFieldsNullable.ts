import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M1-04 follow-up (IMPLEMENTATION_PLAN §4a "Contract amendments", 2026-11-18).
 *
 * - `hyperv_vms."checkpointCount"` becomes NULLable with no default: NULL means
 *   Get-VMSnapshot failed (with a warning), never an invented 0. Existing values stay.
 * - `hyperv_hosts."discoveredAt"` becomes NULLable with no default: it is set only by a
 *   successful discovery. Hosts that were only registered (never discovered:
 *   `lastSuccessAt IS NULL AND hostname IS NULL`) lose the registration-time value the old
 *   `DEFAULT NOW()` gave them. Hosts with discovered data keep their timestamp.
 *
 * `state` / `replicationState` need no change: they are plain VARCHAR without a CHECK, so the
 * new `'unknown'` values of HyperVVMState / HyperVReplicationState are already storable.
 *
 * down() fills NULLs (checkpointCount → 0, discoveredAt → NOW()) before restoring the original
 * defaults and NOT NULL. That NOW() is the pre-amendment behaviour (a registered host showed
 * its insert time); the NULL → value fill is not reversible by a later up().
 */
export class MakeHyperVDiscoveryFieldsNullable1794614400000 implements MigrationInterface {
  name = 'MakeHyperVDiscoveryFieldsNullable1794614400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "checkpointCount" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "checkpointCount" DROP NOT NULL`);

    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "discoveredAt" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "discoveredAt" DROP NOT NULL`);
    await queryRunner.query(
      `UPDATE "hyperv_hosts" SET "discoveredAt" = NULL WHERE "lastSuccessAt" IS NULL AND "hostname" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "hyperv_hosts" SET "discoveredAt" = NOW() WHERE "discoveredAt" IS NULL`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "discoveredAt" SET DEFAULT NOW()`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "discoveredAt" SET NOT NULL`);

    await queryRunner.query(`UPDATE "hyperv_vms" SET "checkpointCount" = 0 WHERE "checkpointCount" IS NULL`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "checkpointCount" SET DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "checkpointCount" SET NOT NULL`);
  }
}
