import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M1-03 / M1-04 / M1-05 (IMPLEMENTATION_PLAN §4a, ADR-012): Hyper-V host registration,
 * stable inventory identity, normalised switches/disks/NICs and discovery runs.
 *
 * Existing data:
 * - `hyperv_hosts."address"` is backfilled from fqdn, falling back to hostname (then ipAddress,
 *   then a per-row placeholder so NOT NULL can never fail).
 * - Duplicate hosts on (migrationProjectId, lower(address)) and duplicate VMs on (hostId, vmId)
 *   are removed BEFORE the unique indexes are created, keeping the newest row (updatedAt, then
 *   createdAt, then id). VMs of a removed host cascade. Counts are reported with RAISE NOTICE.
 *   Removed duplicates are inventory only (rediscoverable) and are not restored by down().
 * - The jsonb columns `virtualSwitches` (hosts) and `virtualDisks`/`networkAdapters` (VMs) are
 *   dropped; their content is superseded by the new child tables on the next discovery.
 *
 * down() re-adds the dropped jsonb columns empty, fills NULLs in discovered host columns with
 * '' / 0 before restoring NOT NULL (registered-but-undiscovered hosts), and drops everything
 * this migration added.
 *
 * Column names follow this service's convention (quoted camelCase, no naming strategy).
 */

/** Discovered host columns that become NULLable; original numeric defaults restored by down(). */
const HOST_DISCOVERED_TEXT = ['hostname', 'ipAddress', 'osVersion', 'osBuild', 'cpuModel', 'hypervVersion'] as const;
const HOST_DISCOVERED_NUMERIC: ReadonlyArray<[string, string]> = [
  ['cpuSockets', '1'],
  ['cpuCoresPerSocket', '1'],
  ['cpuLogicalProcessors', '1'],
  ['totalRamGb', '0'],
  ['freeRamGb', '0'],
  ['numaNodes', '1'],
];

const HOST_NEW_COLUMNS: ReadonlyArray<[string, string]> = [
  ['role', `VARCHAR(16) NOT NULL DEFAULT 'source'`],
  ['credentialId', 'UUID'],
  ['winrmScheme', `VARCHAR(5) NOT NULL DEFAULT 'https'`],
  ['winrmPort', 'INTEGER NOT NULL DEFAULT 5986'],
  ['verifyCert', 'BOOLEAN NOT NULL DEFAULT TRUE'],
  ['connectionStatus', `VARCHAR(32) NOT NULL DEFAULT 'unknown'`],
  ['lastAttemptAt', 'TIMESTAMPTZ'],
  ['lastSuccessAt', 'TIMESTAMPTZ'],
  ['lastErrorType', 'VARCHAR(32)'],
  ['lastErrorMessage', 'TEXT'],
  ['lastRunId', 'UUID'],
  ['capabilities', `JSONB NOT NULL DEFAULT '{}'`],
];

const VM_NEW_COLUMNS: ReadonlyArray<[string, string]> = [
  ['presence', `VARCHAR(16) NOT NULL DEFAULT 'present'`],
  ['lastSeenAt', 'TIMESTAMPTZ'],
  ['lastRunId', 'UUID'],
  ['firmware', `JSONB NOT NULL DEFAULT '{}'`],
  ['configurationVersion', 'VARCHAR'],
  ['processorCompatibilityMode', 'BOOLEAN'],
  ['dynamicMemoryEnabled', 'BOOLEAN'],
  ['memoryStartupGb', 'DECIMAL(10,2)'],
  ['isClustered', 'BOOLEAN'],
  ['guestOsName', 'VARCHAR'],
];

export class AddHyperVRegistrationAndStableInventory1794528000000 implements MigrationInterface {
  name = 'AddHyperVRegistrationAndStableInventory1794528000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1. hyperv_hosts.address: add nullable → backfill → NOT NULL ───────────
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ADD COLUMN "address" VARCHAR(255)`);
    await queryRunner.query(`
      UPDATE "hyperv_hosts"
      SET "address" = COALESCE(
        NULLIF(btrim("fqdn"), ''),
        NULLIF(btrim("hostname"), ''),
        NULLIF(btrim("ipAddress"), ''),
        'unknown-' || "id"::text
      )
      WHERE "address" IS NULL
    `);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "address" SET NOT NULL`);

    // ── 2. Dedupe hosts, then VMs (keep newest), before the unique indexes ───
    await queryRunner.query(`
      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM "hyperv_hosts" h
        USING (
          SELECT "id", row_number() OVER (
            PARTITION BY "migrationProjectId", lower("address")
            ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
          ) AS rn
          FROM "hyperv_hosts"
        ) ranked
        WHERE h."id" = ranked."id" AND ranked.rn > 1;
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'AddHyperVRegistrationAndStableInventory: removed % duplicate hyperv_hosts row(s) on (migrationProjectId, lower(address)); their hyperv_vms rows cascaded', removed;
      END $$
    `);
    await queryRunner.query(`
      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM "hyperv_vms" v
        USING (
          SELECT "id", row_number() OVER (
            PARTITION BY "hostId", "vmId"
            ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
          ) AS rn
          FROM "hyperv_vms"
        ) ranked
        WHERE v."id" = ranked."id" AND ranked.rn > 1;
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'AddHyperVRegistrationAndStableInventory: removed % duplicate hyperv_vms row(s) on (hostId, vmId)', removed;
      END $$
    `);

    // ── 3. Unique identity (ADR-012) ──────────────────────────────────────────
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_hyperv_hosts_project_address" ON "hyperv_hosts" ("migrationProjectId", lower("address"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "hyperv_vms" ADD CONSTRAINT "UQ_hyperv_vms_host_vmid" UNIQUE ("hostId", "vmId")`,
    );

    // ── 4. Discovered host columns become NULLable (no invented defaults) ────
    for (const col of HOST_DISCOVERED_TEXT) {
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" DROP NOT NULL`);
    }
    for (const [col] of HOST_DISCOVERED_NUMERIC) {
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" DROP NOT NULL`);
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" DROP DEFAULT`);
    }

    // ── 5. Host registration/status columns ──────────────────────────────────
    for (const [col, def] of HOST_NEW_COLUMNS) {
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ADD COLUMN "${col}" ${def}`);
    }
    await queryRunner.query(
      `ALTER TABLE "hyperv_hosts" ADD CONSTRAINT "CHK_hyperv_hosts_role" CHECK ("role" IN ('source', 'target', 'both'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "hyperv_hosts" ADD CONSTRAINT "FK_hyperv_hosts_credential" FOREIGN KEY ("credentialId") REFERENCES "managed_credentials"("id") ON DELETE RESTRICT`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_hosts_credentialId" ON "hyperv_hosts" ("credentialId")`);

    // ── 6. VM sync/firmware columns ──────────────────────────────────────────
    for (const [col, def] of VM_NEW_COLUMNS) {
      await queryRunner.query(`ALTER TABLE "hyperv_vms" ADD COLUMN "${col}" ${def}`);
    }
    await queryRunner.query(
      `ALTER TABLE "hyperv_vms" ADD CONSTRAINT "CHK_hyperv_vms_presence" CHECK ("presence" IN ('present', 'missing'))`,
    );

    // ── 7. New tables ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "hyperv_switches" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "hostId" UUID NOT NULL,
        "name" VARCHAR(255) NOT NULL,
        "switchType" VARCHAR(16) NOT NULL,
        "netAdapterDescription" VARCHAR(512),
        "allowManagementOs" BOOLEAN,
        "bandwidthReservationMode" VARCHAR(32),
        "lastRunId" UUID,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_switches" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_hyperv_switches_host_name" UNIQUE ("hostId", "name"),
        CONSTRAINT "FK_hyperv_switches_host" FOREIGN KEY ("hostId") REFERENCES "hyperv_hosts"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "hyperv_vm_disks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "vmId" UUID NOT NULL,
        "controllerType" VARCHAR(8) NOT NULL,
        "controllerNumber" INTEGER NOT NULL,
        "controllerLocation" INTEGER NOT NULL,
        "path" TEXT,
        "isPassThrough" BOOLEAN NOT NULL,
        "format" VARCHAR(16) NOT NULL,
        "vhdType" VARCHAR(16) NOT NULL,
        "virtualSizeGb" DECIMAL(10,2),
        "fileSizeGb" DECIMAL(10,2),
        "parentPath" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_vm_disks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_hyperv_vm_disks_vm" FOREIGN KEY ("vmId") REFERENCES "hyperv_vms"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_vm_disks_vmId" ON "hyperv_vm_disks" ("vmId")`);

    await queryRunner.query(`
      CREATE TABLE "hyperv_vm_nics" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "vmId" UUID NOT NULL,
        "name" VARCHAR(255) NOT NULL,
        "switchName" VARCHAR(255),
        "macAddress" VARCHAR(32),
        "isStaticMac" BOOLEAN,
        "vlanMode" VARCHAR(16),
        "vlanId" INTEGER,
        "ipAddresses" JSONB NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_vm_nics" PRIMARY KEY ("id"),
        CONSTRAINT "FK_hyperv_vm_nics_vm" FOREIGN KEY ("vmId") REFERENCES "hyperv_vms"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_vm_nics_vmId" ON "hyperv_vm_nics" ("vmId")`);

    await queryRunner.query(`
      CREATE TABLE "hyperv_discovery_runs" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "hostId" UUID NOT NULL,
        "trigger" VARCHAR(16) NOT NULL,
        "status" VARCHAR(16) NOT NULL DEFAULT 'queued',
        "actorId" VARCHAR(256),
        "queuedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "startedAt" TIMESTAMPTZ,
        "finishedAt" TIMESTAMPTZ,
        "errorType" VARCHAR(32),
        "errorMessage" TEXT,
        "scriptVersion" VARCHAR(64),
        "schemaVersion" INTEGER,
        "rawOutputSha256" CHAR(64),
        "vmCount" INTEGER,
        "warnings" JSONB NOT NULL DEFAULT '[]',
        CONSTRAINT "PK_hyperv_discovery_runs" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_hyperv_discovery_runs_trigger" CHECK ("trigger" IN ('manual', 'scheduled', 'test-connection')),
        CONSTRAINT "CHK_hyperv_discovery_runs_status" CHECK ("status" IN ('queued', 'running', 'succeeded', 'partial', 'failed')),
        CONSTRAINT "FK_hyperv_discovery_runs_host" FOREIGN KEY ("hostId") REFERENCES "hyperv_hosts"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_hyperv_discovery_runs_host_queuedAt" ON "hyperv_discovery_runs" ("hostId", "queuedAt" DESC)`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_discovery_runs_status" ON "hyperv_discovery_runs" ("status")`);

    // ── 8. Drop the jsonb columns replaced by child tables ───────────────────
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" DROP COLUMN "virtualSwitches"`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" DROP COLUMN "virtualDisks"`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" DROP COLUMN "networkAdapters"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 8. Re-add the dropped jsonb columns (empty; the child-table data is not folded back).
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ADD COLUMN "networkAdapters" JSONB NOT NULL DEFAULT '[]'`);
    await queryRunner.query(`ALTER TABLE "hyperv_vms" ADD COLUMN "virtualDisks" JSONB NOT NULL DEFAULT '[]'`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" ADD COLUMN "virtualSwitches" JSONB NOT NULL DEFAULT '[]'`);

    // 7. New tables.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_hyperv_discovery_runs_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_hyperv_discovery_runs_host_queuedAt"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_discovery_runs"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_hyperv_vm_nics_vmId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_vm_nics"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_hyperv_vm_disks_vmId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_vm_disks"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_switches"`);

    // 6. VM columns.
    await queryRunner.query(`ALTER TABLE "hyperv_vms" DROP CONSTRAINT IF EXISTS "CHK_hyperv_vms_presence"`);
    for (const [col] of [...VM_NEW_COLUMNS].reverse()) {
      await queryRunner.query(`ALTER TABLE "hyperv_vms" DROP COLUMN IF EXISTS "${col}"`);
    }

    // 5. Host columns.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_hyperv_hosts_credentialId"`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" DROP CONSTRAINT IF EXISTS "FK_hyperv_hosts_credential"`);
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" DROP CONSTRAINT IF EXISTS "CHK_hyperv_hosts_role"`);
    for (const [col] of [...HOST_NEW_COLUMNS].reverse()) {
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" DROP COLUMN IF EXISTS "${col}"`);
    }

    // 4. Restore NOT NULL (+ original defaults) on discovered host columns. Registered but
    //    never-discovered hosts have NULLs there, so fill them first or SET NOT NULL fails.
    for (const [col, def] of HOST_DISCOVERED_NUMERIC) {
      await queryRunner.query(`UPDATE "hyperv_hosts" SET "${col}" = 0 WHERE "${col}" IS NULL`);
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" SET DEFAULT ${def}`);
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" SET NOT NULL`);
    }
    for (const col of HOST_DISCOVERED_TEXT) {
      await queryRunner.query(`UPDATE "hyperv_hosts" SET "${col}" = '' WHERE "${col}" IS NULL`);
      await queryRunner.query(`ALTER TABLE "hyperv_hosts" ALTER COLUMN "${col}" SET NOT NULL`);
    }

    // 3. Unique identity.
    await queryRunner.query(`ALTER TABLE "hyperv_vms" DROP CONSTRAINT IF EXISTS "UQ_hyperv_vms_host_vmid"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_hyperv_hosts_project_address"`);

    // 2. Deleted duplicates are not restored (inventory, rediscoverable).
    // 1. address.
    await queryRunner.query(`ALTER TABLE "hyperv_hosts" DROP COLUMN IF EXISTS "address"`);
  }
}
