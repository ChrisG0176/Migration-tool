import { MigrationInterface, QueryRunner } from 'typeorm';

export class MigrationCenter1720000000000 implements MigrationInterface {
  name = 'MigrationCenter1720000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // migration_projects
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_projects" (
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
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_projects" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_projects_projectId" ON "migration_projects" ("projectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_projects_status" ON "migration_projects" ("status")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_projects_scenario" ON "migration_projects" ("scenario")`);

    // migration_phases
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_phases" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phase" VARCHAR NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "durationMinutes" INTEGER,
        "notes" TEXT,
        "completionPercent" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_phases" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_phases_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_phases_projectId" ON "migration_phases" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_phases_status" ON "migration_phases" ("status")`);

    // migration_tasks
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_tasks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phaseId" UUID NOT NULL,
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
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_tasks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_tasks_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_migration_tasks_phase" FOREIGN KEY ("phaseId")
          REFERENCES "migration_phases"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_tasks_projectId" ON "migration_tasks" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_tasks_phaseId" ON "migration_tasks" ("phaseId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_tasks_status" ON "migration_tasks" ("status")`);

    // migration_executions
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_executions" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "taskId" UUID NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "startedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "completedAt" TIMESTAMPTZ,
        "output" TEXT,
        "errorMessage" TEXT,
        "executedBy" VARCHAR NOT NULL,
        "rollbackAvailable" BOOLEAN NOT NULL DEFAULT false,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_executions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_executions_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_executions_projectId" ON "migration_executions" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_executions_taskId" ON "migration_executions" ("taskId")`);

    // migration_validations
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_validations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "taskId" UUID,
        "validationType" VARCHAR NOT NULL,
        "description" TEXT NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "result" TEXT,
        "expectedValue" TEXT,
        "actualValue" TEXT,
        "runAt" TIMESTAMPTZ,
        "durationMs" INTEGER,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_validations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_validations_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_validations_projectId" ON "migration_validations" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_validations_status" ON "migration_validations" ("status")`);

    // migration_checkpoints
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_checkpoints" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "phase" VARCHAR NOT NULL,
        "label" VARCHAR NOT NULL,
        "stateSnapshot" JSONB NOT NULL DEFAULT '{}',
        "createdBy" VARCHAR NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_checkpoints" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_checkpoints_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_checkpoints_projectId" ON "migration_checkpoints" ("migrationProjectId")`);

    // migration_rollbacks
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_rollbacks" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "checkpointId" UUID,
        "triggeredBy" VARCHAR NOT NULL,
        "reason" TEXT NOT NULL,
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "steps" JSONB NOT NULL DEFAULT '[]',
        "startedAt" TIMESTAMPTZ,
        "completedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_rollbacks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_migration_rollbacks_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_migration_rollbacks_projectId" ON "migration_rollbacks" ("migrationProjectId")`);

    // infrastructure_inventories
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "infrastructure_inventories" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "totalAssets" INTEGER NOT NULL DEFAULT 0,
        "summary" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_infrastructure_inventories" PRIMARY KEY ("id"),
        CONSTRAINT "FK_infra_inv_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_infra_inv_projectId" ON "infrastructure_inventories" ("migrationProjectId")`);

    // hyperv_hosts
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "hyperv_hosts" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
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
        "clusterId" UUID,
        "clusterName" VARCHAR,
        "scvmmManaged" BOOLEAN NOT NULL DEFAULT false,
        "numaNodes" INTEGER NOT NULL DEFAULT 1,
        "virtualSwitches" JSONB NOT NULL DEFAULT '[]',
        "storagePools" JSONB NOT NULL DEFAULT '[]',
        "totalVMs" INTEGER NOT NULL DEFAULT 0,
        "runningVMs" INTEGER NOT NULL DEFAULT 0,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_hyperv_hosts" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_hosts_projectId" ON "hyperv_hosts" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_hosts_hostname" ON "hyperv_hosts" ("hostname")`);

    // hyperv_clusters
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "hyperv_clusters" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "clusterName" VARCHAR NOT NULL,
        "fqdn" VARCHAR,
        "nodeCount" INTEGER NOT NULL DEFAULT 0,
        "nodeIds" JSONB NOT NULL DEFAULT '[]',
        "csvPaths" JSONB NOT NULL DEFAULT '[]',
        "quorumType" VARCHAR NOT NULL DEFAULT 'Node Majority',
        "totalCpuCores" INTEGER NOT NULL DEFAULT 0,
        "totalRamGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "totalVMs" INTEGER NOT NULL DEFAULT 0,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_hyperv_clusters" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_clusters_projectId" ON "hyperv_clusters" ("migrationProjectId")`);

    // hyperv_vms
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "hyperv_vms" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "hostId" UUID NOT NULL,
        "clusterId" UUID,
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
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_hyperv_vms" PRIMARY KEY ("id"),
        CONSTRAINT "FK_hyperv_vms_host" FOREIGN KEY ("hostId")
          REFERENCES "hyperv_hosts"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_vms_projectId" ON "hyperv_vms" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_vms_hostId" ON "hyperv_vms" ("hostId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hyperv_vms_state" ON "hyperv_vms" ("state")`);

    // standalone_servers
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "standalone_servers" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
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
        "domainJoined" BOOLEAN NOT NULL DEFAULT false,
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_standalone_servers" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_standalone_servers_projectId" ON "standalone_servers" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_standalone_servers_hostname" ON "standalone_servers" ("hostname")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_standalone_servers_osType" ON "standalone_servers" ("osType")`);

    // cloud_resources
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "cloud_resources" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "provider" VARCHAR NOT NULL,
        "resourceId" VARCHAR NOT NULL,
        "resourceType" VARCHAR NOT NULL,
        "name" VARCHAR NOT NULL,
        "region" VARCHAR NOT NULL,
        "resourceGroup" VARCHAR,
        "tags" JSONB NOT NULL DEFAULT '{}',
        "properties" JSONB NOT NULL DEFAULT '{}',
        "monthlyCostEstimate" DECIMAL(10,2),
        "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_cloud_resources" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_cloud_resources_projectId" ON "cloud_resources" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_cloud_resources_provider" ON "cloud_resources" ("provider")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_cloud_resources_resourceType" ON "cloud_resources" ("resourceType")`);

    // dependency_graphs
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "dependency_graphs" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "nodes" JSONB NOT NULL DEFAULT '[]',
        "edges" JSONB NOT NULL DEFAULT '[]',
        "circularDependencies" JSONB NOT NULL DEFAULT '[]',
        "isolatedNodes" JSONB NOT NULL DEFAULT '[]',
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_dependency_graphs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_dependency_graphs_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_dependency_graphs_projectId" ON "dependency_graphs" ("migrationProjectId")`);

    // risk_assessments
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "risk_assessments" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "overallScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
        "overallLevel" VARCHAR NOT NULL DEFAULT 'low',
        "factors" JSONB NOT NULL DEFAULT '[]',
        "criticalBlockers" JSONB NOT NULL DEFAULT '[]',
        "recommendations" JSONB NOT NULL DEFAULT '[]',
        "complexityScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
        "estimatedDowntimeMinutes" INTEGER NOT NULL DEFAULT 0,
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "generatedBy" VARCHAR NOT NULL DEFAULT 'claude',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_risk_assessments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_risk_assessments_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_risk_assessments_projectId" ON "risk_assessments" ("migrationProjectId")`);

    // ai_recommendations
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ai_recommendations" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "type" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "contentMd" TEXT NOT NULL,
        "provider" VARCHAR NOT NULL DEFAULT 'claude',
        "promptTokens" INTEGER NOT NULL DEFAULT 0,
        "completionTokens" INTEGER NOT NULL DEFAULT 0,
        "modelUsed" VARCHAR NOT NULL,
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ai_recommendations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ai_recommendations_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_ai_recommendations_projectId" ON "ai_recommendations" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_ai_recommendations_type" ON "ai_recommendations" ("type")`);

    // migration_center_reports
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "migration_center_reports" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "reportType" VARCHAR NOT NULL,
        "title" VARCHAR NOT NULL,
        "contentMd" TEXT NOT NULL,
        "format" VARCHAR NOT NULL DEFAULT 'markdown',
        "exportUrl" VARCHAR,
        "generatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "metadata" JSONB NOT NULL DEFAULT '{}',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_migration_center_reports" PRIMARY KEY ("id"),
        CONSTRAINT "FK_mc_reports_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_mc_reports_projectId" ON "migration_center_reports" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_mc_reports_type" ON "migration_center_reports" ("reportType")`);

    // hyperv_migration_plans
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "hyperv_migration_plans" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "sourceHostId" UUID NOT NULL,
        "targetHostId" UUID NOT NULL,
        "vmIds" JSONB NOT NULL DEFAULT '[]',
        "method" VARCHAR NOT NULL DEFAULT 'live-migration',
        "scheduledStart" TIMESTAMPTZ,
        "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
        "storageMapping" JSONB NOT NULL DEFAULT '[]',
        "networkMapping" JSONB NOT NULL DEFAULT '[]',
        "validationChecks" JSONB NOT NULL DEFAULT '[]',
        "rollbackPlan" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_hyperv_migration_plans" PRIMARY KEY ("id"),
        CONSTRAINT "FK_hv_plan_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_hv_plans_projectId" ON "hyperv_migration_plans" ("migrationProjectId")`);

    // standalone_migration_plans
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "standalone_migration_plans" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID NOT NULL,
        "sourceServerId" UUID NOT NULL,
        "targetType" VARCHAR NOT NULL DEFAULT 'hyperv',
        "targetSpec" JSONB NOT NULL DEFAULT '{}',
        "rolesToMigrate" JSONB NOT NULL DEFAULT '[]',
        "applicationsToMigrate" JSONB NOT NULL DEFAULT '[]',
        "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
        "bandwidthRequiredMbps" DECIMAL(10,2),
        "storageRequiredGb" DECIMAL(10,2) NOT NULL DEFAULT 0,
        "networkMapping" JSONB NOT NULL DEFAULT '[]',
        "validationChecks" JSONB NOT NULL DEFAULT '[]',
        "rollbackPlan" JSONB NOT NULL DEFAULT '[]',
        "status" VARCHAR NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_standalone_migration_plans" PRIMARY KEY ("id"),
        CONSTRAINT "FK_sa_plan_project" FOREIGN KEY ("migrationProjectId")
          REFERENCES "migration_projects"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_sa_plans_projectId" ON "standalone_migration_plans" ("migrationProjectId")`);

    // activity_log
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "activity_log" (
        "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
        "migrationProjectId" UUID,
        "projectName" VARCHAR,
        "action" VARCHAR NOT NULL,
        "performedBy" VARCHAR NOT NULL,
        "details" TEXT,
        "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_activity_log" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_activity_log_projectId" ON "activity_log" ("migrationProjectId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_activity_log_timestamp" ON "activity_log" ("timestamp" DESC)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "activity_log"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "standalone_migration_plans"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_migration_plans"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_center_reports"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_recommendations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "risk_assessments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "dependency_graphs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "cloud_resources"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "standalone_servers"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_vms"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_clusters"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "hyperv_hosts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "infrastructure_inventories"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_rollbacks"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_checkpoints"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_validations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_executions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_tasks"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_phases"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "migration_projects"`);
  }
}
