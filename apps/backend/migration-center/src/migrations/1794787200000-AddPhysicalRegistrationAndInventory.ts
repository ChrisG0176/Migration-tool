import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M2-03 (IMPLEMENTATION_PLAN §4b, ADR-012): physical server registration, status, inventory
 * summary, discovery-time findings and discovery runs.
 *
 * Existing data:
 * - `standalone_servers."address"` is backfilled from fqdn, falling back to hostname. Rows with
 *   neither (blank strings) get their own id as a placeholder address so NOT NULL can never fail;
 *   each such row is reported with RAISE NOTICE.
 * - `"osFamily"` is backfilled from `"osType"` when that is 'windows' or 'linux'; other rows
 *   (e.g. 'bare-metal') stay NULL and discovery refuses them (409) until the family is set.
 * - Duplicate servers on (migrationProjectId, lower(address)) are removed BEFORE the unique
 *   index is created, keeping the newest row (updatedAt, then createdAt, then id). The count
 *   is reported with RAISE NOTICE. Removed duplicates are inventory only (rediscoverable) and
 *   are not restored by down(). Nothing references standalone_servers yet, so nothing cascades.
 * - Discovered columns become NULLable (and the numeric ones / domainJoined / discoveredAt lose
 *   their defaults) so a registered-but-undiscovered server never shows invented values.
 *   Existing values stay. `domainJoined` also loses its DEFAULT FALSE: an omitted value would
 *   otherwise claim "not domain joined" for a server that was never read (§4b: never defaults).
 * - The legacy jsonb columns (`disks`, `networkInterfaces`, `runningServices`, ...) are kept.
 *
 * down() drops everything this migration added and restores NOT NULL / the original defaults.
 * Before SET NOT NULL it fills NULLs: `hostname` ← `address` (while that still exists), other
 * text columns ← '', cpuCores/cpuLogicalProcessors ← 1, totalRamGb/totalDiskGb ← 0,
 * domainJoined ← FALSE, discoveredAt ← NOW(). This is LOSSY: after down() the old schema
 * cannot distinguish "unknown / never discovered" from those placeholder values, and a later
 * up() does not turn them back into NULL.
 *
 * Column names follow this service's convention (quoted camelCase, no naming strategy).
 */

/** Discovered text columns that become NULLable (they never had a default). */
const SERVER_DISCOVERED_TEXT = ['hostname', 'osName', 'osVersion', 'cpuModel'] as const;
/** Discovered numeric columns that become NULLable and lose their default; [column, old default]. */
const SERVER_DISCOVERED_NUMERIC: ReadonlyArray<[string, string]> = [
  ['cpuCores', '1'],
  ['cpuLogicalProcessors', '1'],
  ['totalRamGb', '0'],
  ['totalDiskGb', '0'],
];

/** Added after `address` / `osFamily` (which need a backfill and are handled separately). */
const SERVER_NEW_COLUMNS: ReadonlyArray<[string, string]> = [
  // Registration
  ['credentialId', 'UUID'],
  ['port', 'INTEGER'],
  ['winrmScheme', `VARCHAR(5) NOT NULL DEFAULT 'https'`],
  ['verifyCert', 'BOOLEAN NOT NULL DEFAULT TRUE'],
  ['useSudo', 'BOOLEAN NOT NULL DEFAULT FALSE'],
  ['sshHostKeySha256', 'VARCHAR(128)'],
  // Status
  ['connectionStatus', `VARCHAR(32) NOT NULL DEFAULT 'unknown'`],
  ['lastAttemptAt', 'TIMESTAMPTZ'],
  ['lastSuccessAt', 'TIMESTAMPTZ'],
  ['lastErrorType', 'VARCHAR(32)'],
  ['lastErrorMessage', 'TEXT'],
  ['lastRunId', 'UUID'],
  // Inventory + summary
  ['inventory', 'JSONB'],
  ['bootMode', 'VARCHAR(16)'],
  ['secureBootEnabled', 'BOOLEAN'],
  ['tpmPresent', 'BOOLEAN'],
  ['tpmVersion', 'VARCHAR(32)'],
  ['manufacturer', 'VARCHAR(255)'],
  ['model', 'VARCHAR(255)'],
  ['serialNumber', 'VARCHAR(255)'],
  ['isVirtual', 'BOOLEAN'],
  ['virtualPlatform', 'VARCHAR(64)'],
  ['architecture', 'VARCHAR(32)'],
  ['kernelVersion', 'VARCHAR(255)'],
  ['hasLvm', 'BOOLEAN'],
  ['hasSoftwareRaid', 'BOOLEAN'],
  ['hasDynamicDisks', 'BOOLEAN'],
  ['bootDiskPartitionStyle', 'VARCHAR(16)'],
  // Findings (M2-04)
  ['findings', `JSONB NOT NULL DEFAULT '[]'`],
  ['findingsRulesVersion', 'TEXT'],
  ['findingsEvaluatedAt', 'TIMESTAMPTZ'],
  ['blockerCount', 'INTEGER NOT NULL DEFAULT 0'],
];

export class AddPhysicalRegistrationAndInventory1794787200000 implements MigrationInterface {
  name = 'AddPhysicalRegistrationAndInventory1794787200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1. address: add nullable → report placeholders → backfill → NOT NULL ─
    await queryRunner.query(`ALTER TABLE "standalone_servers" ADD COLUMN "address" VARCHAR(255)`);
    await queryRunner.query(`
      DO $$
      DECLARE r record; n integer := 0;
      BEGIN
        FOR r IN
          SELECT "id" FROM "standalone_servers"
          WHERE NULLIF(btrim("fqdn"), '') IS NULL AND NULLIF(btrim("hostname"), '') IS NULL
        LOOP
          RAISE NOTICE 'AddPhysicalRegistrationAndInventory: standalone_servers row % has neither fqdn nor hostname; address set to its id', r."id";
          n := n + 1;
        END LOOP;
        RAISE NOTICE 'AddPhysicalRegistrationAndInventory: % standalone_servers row(s) got their id as placeholder address', n;
      END $$
    `);
    await queryRunner.query(`
      UPDATE "standalone_servers"
      SET "address" = COALESCE(
        NULLIF(btrim("fqdn"), ''),
        NULLIF(btrim("hostname"), ''),
        "id"::text
      )
      WHERE "address" IS NULL
    `);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "address" SET NOT NULL`);

    // ── 2. osFamily: add → backfill from osType → CHECK ──────────────────────
    await queryRunner.query(`ALTER TABLE "standalone_servers" ADD COLUMN "osFamily" VARCHAR(16)`);
    await queryRunner.query(
      `UPDATE "standalone_servers" SET "osFamily" = "osType" WHERE "osType" IN ('windows', 'linux')`,
    );
    await queryRunner.query(
      `ALTER TABLE "standalone_servers" ADD CONSTRAINT "CHK_standalone_servers_osFamily" CHECK ("osFamily" IN ('windows', 'linux'))`,
    );

    // ── 3. Dedupe (keep newest), then unique identity (ADR-012) ──────────────
    await queryRunner.query(`
      DO $$
      DECLARE removed integer;
      BEGIN
        DELETE FROM "standalone_servers" s
        USING (
          SELECT "id", row_number() OVER (
            PARTITION BY "migrationProjectId", lower("address")
            ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
          ) AS rn
          FROM "standalone_servers"
        ) ranked
        WHERE s."id" = ranked."id" AND ranked.rn > 1;
        GET DIAGNOSTICS removed = ROW_COUNT;
        RAISE NOTICE 'AddPhysicalRegistrationAndInventory: removed % duplicate standalone_servers row(s) on (migrationProjectId, lower(address))', removed;
      END $$
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_standalone_servers_project_address" ON "standalone_servers" ("migrationProjectId", lower("address"))`,
    );

    // ── 4. Discovered columns become NULLable (no invented defaults) ─────────
    for (const col of SERVER_DISCOVERED_TEXT) {
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" DROP NOT NULL`);
    }
    for (const [col] of SERVER_DISCOVERED_NUMERIC) {
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" DROP NOT NULL`);
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" DROP DEFAULT`);
    }
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "domainJoined" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "domainJoined" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "discoveredAt" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "discoveredAt" DROP DEFAULT`);

    // ── 5. Registration / status / inventory / findings columns ──────────────
    for (const [col, def] of SERVER_NEW_COLUMNS) {
      await queryRunner.query(`ALTER TABLE "standalone_servers" ADD COLUMN "${col}" ${def}`);
    }
    await queryRunner.query(
      `ALTER TABLE "standalone_servers" ADD CONSTRAINT "FK_standalone_servers_credential" FOREIGN KEY ("credentialId") REFERENCES "managed_credentials"("id") ON DELETE RESTRICT`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_standalone_servers_credentialId" ON "standalone_servers" ("credentialId")`);

    // ── 6. Discovery runs ─────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "standalone_discovery_runs" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "serverId" UUID NOT NULL,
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
        "diskCount" INTEGER,
        "findingsCount" INTEGER,
        "blockerCount" INTEGER,
        "warnings" JSONB NOT NULL DEFAULT '[]',
        CONSTRAINT "PK_standalone_discovery_runs" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_standalone_discovery_runs_trigger" CHECK ("trigger" IN ('manual', 'scheduled', 'test-connection')),
        CONSTRAINT "CHK_standalone_discovery_runs_status" CHECK ("status" IN ('queued', 'running', 'succeeded', 'partial', 'failed')),
        CONSTRAINT "FK_standalone_discovery_runs_server" FOREIGN KEY ("serverId") REFERENCES "standalone_servers"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_standalone_discovery_runs_server_queuedAt" ON "standalone_discovery_runs" ("serverId", "queuedAt" DESC)`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_standalone_discovery_runs_status" ON "standalone_discovery_runs" ("status")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 6. Discovery runs.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_standalone_discovery_runs_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_standalone_discovery_runs_server_queuedAt"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "standalone_discovery_runs"`);

    // 5. Registration / status / inventory / findings columns.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_standalone_servers_credentialId"`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" DROP CONSTRAINT IF EXISTS "FK_standalone_servers_credential"`);
    for (const [col] of [...SERVER_NEW_COLUMNS].reverse()) {
      await queryRunner.query(`ALTER TABLE "standalone_servers" DROP COLUMN IF EXISTS "${col}"`);
    }

    // 4. Restore NOT NULL + original defaults. Registered-but-undiscovered servers have NULLs
    //    there, so fill them first or SET NOT NULL fails. LOSSY: the fill values replace the
    //    "unknown" meaning of NULL (see the header comment). hostname is filled from address,
    //    which is why this runs before address is dropped.
    await queryRunner.query(`UPDATE "standalone_servers" SET "discoveredAt" = NOW() WHERE "discoveredAt" IS NULL`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "discoveredAt" SET DEFAULT NOW()`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "discoveredAt" SET NOT NULL`);
    await queryRunner.query(`UPDATE "standalone_servers" SET "domainJoined" = FALSE WHERE "domainJoined" IS NULL`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "domainJoined" SET DEFAULT FALSE`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "domainJoined" SET NOT NULL`);
    for (const [col, def] of SERVER_DISCOVERED_NUMERIC) {
      await queryRunner.query(`UPDATE "standalone_servers" SET "${col}" = ${def} WHERE "${col}" IS NULL`);
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" SET DEFAULT ${def}`);
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" SET NOT NULL`);
    }
    await queryRunner.query(`UPDATE "standalone_servers" SET "hostname" = "address" WHERE "hostname" IS NULL`);
    for (const col of SERVER_DISCOVERED_TEXT) {
      await queryRunner.query(`UPDATE "standalone_servers" SET "${col}" = '' WHERE "${col}" IS NULL`);
      await queryRunner.query(`ALTER TABLE "standalone_servers" ALTER COLUMN "${col}" SET NOT NULL`);
    }

    // 3. Unique identity. Deleted duplicates are not restored (inventory, rediscoverable).
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_standalone_servers_project_address"`);

    // 2. osFamily.
    await queryRunner.query(`ALTER TABLE "standalone_servers" DROP CONSTRAINT IF EXISTS "CHK_standalone_servers_osFamily"`);
    await queryRunner.query(`ALTER TABLE "standalone_servers" DROP COLUMN IF EXISTS "osFamily"`);

    // 1. address.
    await queryRunner.query(`ALTER TABLE "standalone_servers" DROP COLUMN IF EXISTS "address"`);
  }
}
