import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddHyperVChildTenantOwnership1797436800000 implements MigrationInterface {
  name = 'AddHyperVChildTenantOwnership1797436800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['hyperv_vms', 'hyperv_switches', 'hyperv_vm_disks', 'hyperv_vm_nics']) {
      await queryRunner.query(`ALTER TABLE "${table}" ADD "tenantId" character varying(128)`);
      await queryRunner.query(`CREATE INDEX "IDX_${table}_tenantId" ON "${table}" ("tenantId")`);
    }
    await queryRunner.query('UPDATE "hyperv_vms" v SET "tenantId" = h."tenantId" FROM "hyperv_hosts" h WHERE v."hostId" = h."id"');
    await queryRunner.query('UPDATE "hyperv_switches" s SET "tenantId" = h."tenantId" FROM "hyperv_hosts" h WHERE s."hostId" = h."id"');
    await queryRunner.query('UPDATE "hyperv_vm_disks" d SET "tenantId" = v."tenantId" FROM "hyperv_vms" v WHERE d."vmId" = v."id"');
    await queryRunner.query('UPDATE "hyperv_vm_nics" n SET "tenantId" = v."tenantId" FROM "hyperv_vms" v WHERE n."vmId" = v."id"');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['hyperv_vm_nics', 'hyperv_vm_disks', 'hyperv_switches', 'hyperv_vms']) {
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_${table}_tenantId"`);
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN "tenantId"`);
    }
  }
}
