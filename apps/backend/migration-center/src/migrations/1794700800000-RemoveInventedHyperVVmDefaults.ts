import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M1-04 follow-up (IMPLEMENTATION_PLAN §4a: values that could not be read are NULL, never
 * invented defaults).
 *
 * - `hyperv_vms."memoryAssignedGb"` becomes NULLable with no default: NULL means the adapter
 *   could not read it, never an invented 0. Existing values stay.
 * - `hyperv_vms."state"` / `"replicationState"` lose their defaults (`'stopped'`,
 *   `'not-replicating'`) but stay NOT NULL: the sync always writes them (`'unknown'` when the
 *   Hyper-V value is unmapped), so a writer that omits them now fails instead of storing an
 *   invented value.
 *
 * down() fills NULL memoryAssignedGb with 0 before restoring DEFAULT 0 / NOT NULL and the two
 * original defaults. The NULL → 0 fill is not reversible by a later up().
 */
export class RemoveInventedHyperVVmDefaults1794700800000 implements MigrationInterface {
  name = 'RemoveInventedHyperVVmDefaults1794700800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "memoryAssignedGb" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "memoryAssignedGb" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "state" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "replicationState" DROP DEFAULT`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "replicationState" SET DEFAULT 'not-replicating'`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "state" SET DEFAULT 'stopped'`);
    await queryRunner.query(`UPDATE "hyperv_vms" SET "memoryAssignedGb" = 0 WHERE "memoryAssignedGb" IS NULL`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "memoryAssignedGb" SET DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ALTER COLUMN "memoryAssignedGb" SET NOT NULL`);
  }
}
