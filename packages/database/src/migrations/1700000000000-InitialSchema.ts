import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Enable uuid-ossp extension
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    // user_profiles (auth service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_profiles" (
        "id" VARCHAR NOT NULL,
        "email" VARCHAR NOT NULL UNIQUE,
        "displayName" VARCHAR,
        "locale" VARCHAR NOT NULL DEFAULT 'en',
        "role" VARCHAR NOT NULL DEFAULT 'engineer',
        "projectIds" JSONB NOT NULL DEFAULT '[]',
        "lastLoginAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_profiles" PRIMARY KEY ("id")
      )
    `);

    // clients
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "clients" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "name" VARCHAR NOT NULL,
        "contactEmail" VARCHAR,
        "contactName" VARCHAR,
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_clients" PRIMARY KEY ("id")
      )
    `);

    // projects
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "projects" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "clientId" UUID NOT NULL,
        "name" VARCHAR NOT NULL,
        "description" TEXT,
        "status" VARCHAR NOT NULL DEFAULT 'active',
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_projects" PRIMARY KEY ("id"),
        CONSTRAINT "FK_projects_client" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_projects_clientId" ON "projects" ("clientId")`);

    // team_members
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "team_members" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" UUID NOT NULL,
        "userId" VARCHAR NOT NULL,
        "role" VARCHAR NOT NULL DEFAULT 'engineer',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_team_members" PRIMARY KEY ("id"),
        CONSTRAINT "FK_team_members_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_team_members_projectId" ON "team_members" ("projectId")`);

    // assets (discovery service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "assets" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "hostname" VARCHAR NOT NULL,
        "ipAddress" VARCHAR,
        "macAddress" VARCHAR,
        "assetType" VARCHAR NOT NULL DEFAULT 'unknown',
        "discoverySource" VARCHAR NOT NULL DEFAULT 'manual',
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "tags" JSONB NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assets" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_assets_projectId" ON "assets" ("projectId")`);

    // topology_snapshots (topology service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "topology_snapshots" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "label" VARCHAR NOT NULL,
        "nodes" JSONB NOT NULL DEFAULT '[]',
        "edges" JSONB NOT NULL DEFAULT '[]',
        "layout" VARCHAR NOT NULL DEFAULT 'dagre',
        "activeLayer" VARCHAR NOT NULL DEFAULT 'physical',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_topology_snapshots" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_topology_snapshots_projectId" ON "topology_snapshots" ("projectId")`);

    // migration_waves (migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_waves" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "name" VARCHAR NOT NULL,
        "description" TEXT,
        "waveNumber" INTEGER NOT NULL DEFAULT 1,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "scheduledStart" TIMESTAMPTZ,
        "scheduledEnd" TIMESTAMPTZ,
        "actualStart" TIMESTAMPTZ,
        "actualEnd" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_waves" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_waves_projectId" ON "migration_waves" ("projectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_waves_status" ON "migration_waves" ("status")`);

    // wave_assets (migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "wave_assets" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "waveId" UUID NOT NULL,
        "assetId" VARCHAR NOT NULL,
        "assetHostname" VARCHAR NOT NULL,
        "migrationOrder" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_wave_assets" PRIMARY KEY ("id"),
        CONSTRAINT "FK_wave_assets_wave" FOREIGN KEY ("waveId") REFERENCES "migration_waves"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_wave_assets_waveId" ON "wave_assets" ("waveId")`);

    // checklist_items (migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "checklist_items" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "waveId" UUID NOT NULL,
        "phase" VARCHAR NOT NULL DEFAULT 'pre-checks',
        "title" VARCHAR NOT NULL,
        "description" TEXT,
        "assignedTo" VARCHAR,
        "completed" BOOLEAN NOT NULL DEFAULT false,
        "completedAt" TIMESTAMPTZ,
        "sortOrder" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_checklist_items" PRIMARY KEY ("id"),
        CONSTRAINT "FK_checklist_items_wave" FOREIGN KEY ("waveId") REFERENCES "migration_waves"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_checklist_items_waveId" ON "checklist_items" ("waveId")`);

    // dns_zones (dns service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "dns_zones" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "zoneName" VARCHAR NOT NULL,
        "sourceNameserver" VARCHAR NOT NULL,
        "targetNameserver" VARCHAR NOT NULL,
        "sourceRecords" JSONB NOT NULL DEFAULT '[]',
        "targetRecords" JSONB NOT NULL DEFAULT '[]',
        "propagationStatus" VARCHAR NOT NULL DEFAULT 'pending',
        "cutoverAt" TIMESTAMPTZ,
        "ttlOverride" INTEGER,
        "notes" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_dns_zones" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_dns_zones_projectId" ON "dns_zones" ("projectId")`);

    // ad_migrations (ad-migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ad_migrations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "sourceOu" VARCHAR,
        "targetDomain" VARCHAR,
        "usersCount" INTEGER NOT NULL DEFAULT 0,
        "groupsCount" INTEGER NOT NULL DEFAULT 0,
        "computersCount" INTEGER NOT NULL DEFAULT 0,
        "gpoPoliciesCount" INTEGER NOT NULL DEFAULT 0,
        "notes" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        CONSTRAINT "PK_ad_migrations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_ad_migrations_status" ON "ad_migrations" ("status")`);

    // vm_migrations (vm-migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vm_migrations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "sourceVm" JSONB NOT NULL DEFAULT '{}',
        "targetSpec" JSONB NOT NULL DEFAULT '{}',
        "estimatedDowntimeMinutes" INTEGER,
        "notes" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        CONSTRAINT "PK_vm_migrations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_vm_migrations_status" ON "vm_migrations" ("status")`);

    // cloud_migrations (cloud-migration service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "cloud_migrations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'planned',
        "cloudProvider" VARCHAR NOT NULL,
        "migrationStrategy" VARCHAR NOT NULL DEFAULT 'lift-and-shift',
        "resourceGroups" JSONB NOT NULL DEFAULT '[]',
        "estimatedMonthlyCost" DECIMAL(10,2),
        "notes" TEXT,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        CONSTRAINT "PK_cloud_migrations" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_cloud_migrations_status" ON "cloud_migrations" ("status")`);

    // install_wizards (install-wizard service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "install_wizards" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "softwareName" VARCHAR NOT NULL,
        "version" VARCHAR,
        "targetOs" VARCHAR NOT NULL DEFAULT 'windows',
        "steps" JSONB NOT NULL DEFAULT '[]',
        "currentStep" INTEGER NOT NULL DEFAULT 0,
        "status" VARCHAR NOT NULL DEFAULT 'not-started',
        "exportUrl" VARCHAR,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "completedAt" TIMESTAMPTZ,
        CONSTRAINT "PK_install_wizards" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_install_wizards_projectId" ON "install_wizards" ("projectId")`);

    // runbooks (ai-runbook service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "runbooks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "content" TEXT NOT NULL,
        "assetIds" JSONB NOT NULL DEFAULT '[]',
        "aiProvider" VARCHAR NOT NULL DEFAULT 'claude',
        "promptTokens" INTEGER NOT NULL DEFAULT 0,
        "completionTokens" INTEGER NOT NULL DEFAULT 0,
        "status" VARCHAR NOT NULL DEFAULT 'draft',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_runbooks" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_runbooks_projectId" ON "runbooks" ("projectId")`);

    // troubleshoot_sessions (troubleshoot service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "troubleshoot_sessions" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "description" TEXT,
        "assetIds" JSONB NOT NULL DEFAULT '[]',
        "messages" JSONB NOT NULL DEFAULT '[]',
        "resolution" TEXT,
        "status" VARCHAR NOT NULL DEFAULT 'open',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_troubleshoot_sessions" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_troubleshoot_sessions_projectId" ON "troubleshoot_sessions" ("projectId")`);

    // known_issues (troubleshoot service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "known_issues" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "symptom" TEXT NOT NULL,
        "resolution" TEXT NOT NULL,
        "affectedAssetTypes" JSONB NOT NULL DEFAULT '[]',
        "tags" JSONB NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_known_issues" PRIMARY KEY ("id")
      )
    `);

    // reports (reports service)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reports" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "reportType" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "content" TEXT NOT NULL,
        "exportUrl" VARCHAR,
        "format" VARCHAR NOT NULL DEFAULT 'markdown',
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_reports" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_reports_projectId" ON "reports" ("projectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_reports_reportType" ON "reports" ("reportType")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "reports"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "known_issues"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "troubleshoot_sessions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "runbooks"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "install_wizards"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "cloud_migrations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vm_migrations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ad_migrations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "dns_zones"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "checklist_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "wave_assets"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_waves"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "topology_snapshots"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "assets"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "team_members"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "projects"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "clients"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_profiles"`);
  }
}
