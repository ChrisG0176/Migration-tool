import { MigrationInterface, QueryRunner } from 'typeorm';
export class InitialSchema1719446400000 implements MigrationInterface {
  name = 'InitialSchema1719446400000';
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(`
      CREATE TABLE "migration_projects" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" VARCHAR NOT NULL,
        "name" VARCHAR NOT NULL,
        "description" TEXT,
        "scenario" VARCHAR NOT NULL DEFAULT 'onprem-to-onprem',
        "subScenario" VARCHAR NOT NULL DEFAULT 'physical-to-physical',
        "categories" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR NOT NULL DEFAULT 'draft',
        "currentPhase" VARCHAR NOT NULL DEFAULT 'discovery',
        "sourceEnvironment" JSONB NOT NULL DEFAULT '{}',
        "targetEnvironment" JSONB NOT NULL DEFAULT '{}',
        "assignedEngineerIds" JSONB NOT NULL DEFAULT '[]',
        "scheduledCutover" TIMESTAMPTZ,
        "estimatedDowntimeMinutes" INTEGER,
        "riskLevel" VARCHAR,
        "riskScore" DECIMAL(5,2),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_projects" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_projects_projectId" ON "migration_projects" ("projectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_projects_scenario" ON "migration_projects" ("scenario")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_projects_status" ON "migration_projects" ("status")`);

    await queryRunner.query(`
      CREATE TABLE "migration_phases" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phase" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "durationMinutes" INTEGER,
        "notes" TEXT,
        "completionPercent" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_phases" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_phases_project" FOREIGN KEY ("migrationProjectId") REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_phases_migrationProjectId" ON "migration_phases" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_phases_status" ON "migration_phases" ("status")`);

    await queryRunner.query(`
      CREATE TABLE "migration_tasks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phaseId" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "description" TEXT,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "assignedEngineerId" VARCHAR,
        "priority" INTEGER NOT NULL DEFAULT 0,
        "dependsOnTaskIds" JSONB NOT NULL DEFAULT '[]',
        "estimatedMinutes" INTEGER,
        "actualMinutes" INTEGER,
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "errorMessage" TEXT,
        "retryCount" INTEGER NOT NULL DEFAULT 0,
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_tasks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_tasks_project" FOREIGN KEY ("migrationProjectId") REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_tasks_migrationProjectId" ON "migration_tasks" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_migration_tasks_status" ON "migration_tasks" ("status")`);

    await queryRunner.query(`
      CREATE TABLE "migration_checkpoints" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phase" VARCHAR NOT NULL,
        "label" VARCHAR NOT NULL,
        "stateSnapshot" JSONB NOT NULL DEFAULT '{}',
        "createdBy" VARCHAR NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_checkpoints" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_checkpoints_project" FOREIGN KEY ("migrationProjectId") REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_checkpoints_migrationProjectId" ON "migration_checkpoints" ("migrationProjectId")`);

    await queryRunner.query(`
      CREATE TABLE "migration_rollbacks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "checkpointId" VARCHAR,
        "triggeredBy" VARCHAR NOT NULL,
        "reason" TEXT NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "steps" JSONB NOT NULL DEFAULT '[]',
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_migration_rollbacks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_rollbacks_project" FOREIGN KEY ("migrationProjectId") REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_migration_rollbacks_migrationProjectId" ON "migration_rollbacks" ("migrationProjectId")`);

    await queryRunner.query(`
      CREATE TABLE "activity_log" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR,
        "projectName" VARCHAR,
        "action" VARCHAR NOT NULL,
        "performedBy" VARCHAR NOT NULL,
        "details" TEXT,
        "timestamp" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_activity_log" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_activity_log_migrationProjectId" ON "activity_log" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_activity_log_timestamp" ON "activity_log" ("timestamp")`);

    await queryRunner.query(`
      CREATE TABLE "hyperv_clusters" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "clusterName" VARCHAR NOT NULL,
        "fqdn" VARCHAR,
        "nodeCount" INTEGER NOT NULL DEFAULT 0,
        "nodeIds" JSONB NOT NULL DEFAULT '[]',
        "csvPaths" JSONB NOT NULL DEFAULT '[]',
        "quorumType" VARCHAR NOT NULL DEFAULT 'Node Majority',
        "totalCpuCores" INTEGER NOT NULL DEFAULT 0,
        "totalRamGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "totalVMs" INTEGER NOT NULL DEFAULT 0,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_clusters" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_clusters_migrationProjectId" ON "hyperv_clusters" ("migrationProjectId")`);

    await queryRunner.query(`
      CREATE TABLE "hyperv_hosts" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "hostname" VARCHAR NOT NULL,
        "ipAddress" VARCHAR NOT NULL,
        "fqdn" VARCHAR,
        "osVersion" VARCHAR NOT NULL,
        "osBuild" VARCHAR NOT NULL,
        "cpuSockets" INTEGER NOT NULL DEFAULT 1,
        "cpuCoresPerSocket" INTEGER NOT NULL DEFAULT 1,
        "cpuLogicalProcessors" INTEGER NOT NULL DEFAULT 1,
        "cpuModel" VARCHAR NOT NULL,
        "totalRamGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "freeRamGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "hypervVersion" VARCHAR NOT NULL,
        "clusterId" VARCHAR,
        "clusterName" VARCHAR,
        "scvmmManaged" BOOLEAN NOT NULL DEFAULT FALSE,
        "numaNodes" INTEGER NOT NULL DEFAULT 1,
        "virtualSwitches" JSONB NOT NULL DEFAULT '[]',
        "storagePools" JSONB NOT NULL DEFAULT '[]',
        "totalVMs" INTEGER NOT NULL DEFAULT 0,
        "runningVMs" INTEGER NOT NULL DEFAULT 0,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_hosts" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_hosts_migrationProjectId" ON "hyperv_hosts" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_hosts_hostname" ON "hyperv_hosts" ("hostname")`);

    await queryRunner.query(`
      CREATE TABLE "hyperv_vms" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "hostId" UUID NOT NULL,
        "clusterId" VARCHAR,
        "vmName" VARCHAR NOT NULL,
        "vmId" VARCHAR NOT NULL,
        "generation" VARCHAR NOT NULL DEFAULT 'gen2',
        "state" VARCHAR NOT NULL DEFAULT 'stopped',
        "cpuCount" INTEGER NOT NULL DEFAULT 1,
        "memoryAssignedGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "memoryDemandGb" DECIMAL(10,2),
        "memoryDynamicMin" DECIMAL(10,2),
        "memoryDynamicMax" DECIMAL(10,2),
        "uptime" BIGINT,
        "integrationServicesVersion" VARCHAR,
        "checkpointCount" INTEGER NOT NULL DEFAULT 0,
        "replicationState" VARCHAR NOT NULL DEFAULT 'not-replicating',
        "replicationHealth" VARCHAR,
        "virtualDisks" JSONB NOT NULL DEFAULT '[]',
        "networkAdapters" JSONB NOT NULL DEFAULT '[]',
        "guestOsType" VARCHAR,
        "guestOsVersion" VARCHAR,
        "ipAddresses" JSONB NOT NULL DEFAULT '[]',
        "notes" TEXT,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_hyperv_vms" PRIMARY KEY ("id"),
        CONSTRAINT "FK_hyperv_vms_host" FOREIGN KEY ("hostId") REFERENCES "hyperv_hosts"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_vms_migrationProjectId" ON "hyperv_vms" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_vms_hostId" ON "hyperv_vms" ("hostId")`);
    await queryRunner.query(`CREATE INDEX "IDX_hyperv_vms_state" ON "hyperv_vms" ("state")`);

    await queryRunner.query(`
      CREATE TABLE "standalone_servers" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" VARCHAR NOT NULL,
        "hostname" VARCHAR NOT NULL,
        "fqdn" VARCHAR,
        "ipAddresses" JSONB NOT NULL DEFAULT '[]',
        "macAddresses" JSONB NOT NULL DEFAULT '[]',
        "osType" VARCHAR NOT NULL DEFAULT 'windows',
        "osName" VARCHAR NOT NULL,
        "osVersion" VARCHAR NOT NULL,
        "osBuild" VARCHAR,
        "cpuModel" VARCHAR NOT NULL,
        "cpuCores" INTEGER NOT NULL DEFAULT 1,
        "cpuLogicalProcessors" INTEGER NOT NULL DEFAULT 1,
        "totalRamGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "totalDiskGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "disks" JSONB NOT NULL DEFAULT '[]',
        "networkInterfaces" JSONB NOT NULL DEFAULT '[]',
        "windowsRoles" JSONB NOT NULL DEFAULT '[]',
        "windowsFeatures" JSONB NOT NULL DEFAULT '[]',
        "installedSoftware" JSONB NOT NULL DEFAULT '[]',
        "runningServices" JSONB NOT NULL DEFAULT '[]',
        "scheduledTasks" JSONB NOT NULL DEFAULT '[]',
        "certificates" JSONB NOT NULL DEFAULT '[]',
        "localUsers" JSONB NOT NULL DEFAULT '[]',
        "localGroups" JSONB NOT NULL DEFAULT '[]',
        "networkShares" JSONB NOT NULL DEFAULT '[]',
        "printers" JSONB NOT NULL DEFAULT '[]',
        "iisConfig" JSONB,
        "sqlInstances" JSONB NOT NULL DEFAULT '[]',
        "domain" VARCHAR,
        "domainJoined" BOOLEAN NOT NULL DEFAULT FALSE,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_standalone_servers" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_servers_migrationProjectId" ON "standalone_servers" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_servers_hostname" ON "standalone_servers" ("hostname")`);
    await queryRunner.query(`CREATE INDEX "IDX_standalone_servers_osType" ON "standalone_servers" ("osType")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "standalone_servers"`);
    await queryRunner.query(`DROP TABLE "hyperv_vms"`);
    await queryRunner.query(`DROP TABLE "hyperv_hosts"`);
    await queryRunner.query(`DROP TABLE "hyperv_clusters"`);
    await queryRunner.query(`DROP TABLE "activity_log"`);
    await queryRunner.query(`DROP TABLE "migration_rollbacks"`);
    await queryRunner.query(`DROP TABLE "migration_checkpoints"`);
    await queryRunner.query(`DROP TABLE "migration_tasks"`);
    await queryRunner.query(`DROP TABLE "migration_phases"`);
    await queryRunner.query(`DROP TABLE "migration_projects"`);
  }
}
