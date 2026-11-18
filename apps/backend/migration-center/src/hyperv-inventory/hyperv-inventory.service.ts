// ProWinTech Migration Suite — migration-center — Hyper-V inventory service
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './entities/hyperv-cluster.entity';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';
import { HyperVAdapter } from '@pwt-ms/discovery-adapters';
import type { HyperVCredentials } from '@pwt-ms/discovery-adapters';
import { CredentialsService } from '../credentials/credentials.service';

/** Shape of the Bull job payload: ids and connection options only, never a secret (M0-05). */
export type HyperVDiscoveryJobData = Pick<
  DiscoverHyperVDto,
  'migrationProjectId' | 'host' | 'credentialId' | 'winrmPort' | 'winrmScheme' | 'ignoreSslErrors'
>;

/** Bull v3 retention: completed jobs kept 24 h / max 1000, failed jobs 7 days (age in seconds). */
export const HYPERV_DISCOVERY_JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

@Injectable()
export class HyperVInventoryService {
  private readonly logger = new Logger(HyperVInventoryService.name);
  private readonly adapter = new HyperVAdapter();

  constructor(
    @InjectRepository(HyperVHostEntity) private readonly hostRepo: Repository<HyperVHostEntity>,
    @InjectRepository(HyperVVMEntity) private readonly vmRepo: Repository<HyperVVMEntity>,
    @InjectRepository(HyperVClusterEntity) private readonly clusterRepo: Repository<HyperVClusterEntity>,
    @InjectQueue('hyperv-discovery') private readonly discoveryQueue: Queue,
    private readonly credentials: CredentialsService,
  ) {}

  async enqueueDiscovery(dto: DiscoverHyperVDto): Promise<{ jobId: string }> {
    // Fail fast on an unknown or wrong-kind credential (metadata only, no decryption).
    const credential = await this.credentials.get(dto.credentialId);
    if (credential.kind !== 'winrm') {
      throw new BadRequestException(`Credential ${dto.credentialId} has kind ${credential.kind}; Hyper-V discovery needs winrm`);
    }
    // Explicit allow-list: the job payload in Redis carries the credential id, never a secret.
    const data: HyperVDiscoveryJobData = {
      migrationProjectId: dto.migrationProjectId,
      host: dto.host,
      credentialId: dto.credentialId,
      winrmPort: dto.winrmPort,
      winrmScheme: dto.winrmScheme,
      ignoreSslErrors: dto.ignoreSslErrors,
    };
    const job = await this.discoveryQueue.add('discover-host', data, {
      attempts: 2,
      backoff: 5000,
      ...HYPERV_DISCOVERY_JOB_RETENTION,
    });
    this.logger.log(`Hyper-V discovery queued for ${dto.host}, jobId=${job.id}`);
    return { jobId: String(job.id) };
  }

  async discoverAndPersist(dto: HyperVDiscoveryJobData): Promise<{
    host: HyperVHostEntity;
    vmsCount: number;
    clustersCount: number;
  }> {
    this.logger.log(`Starting Hyper-V discovery for ${dto.host}`);

    // Resolve the credential in-process right before connecting (audited as
    // credential.resolve); the secret only lives for the duration of the WinRM call.
    const credential = await this.credentials.resolveSecret(
      dto.credentialId,
      { actorId: 'system:migration-center', purpose: 'hyperv-discovery' },
      ['winrm'],
    );
    const creds: HyperVCredentials = {
      username: credential.username,
      password: credential.secret,
      domain: credential.domain ?? undefined,
      winrmPort: dto.winrmPort,
      winrmScheme: dto.winrmScheme,
      verifyCert: dto.ignoreSslErrors !== undefined ? !dto.ignoreSslErrors : undefined,
    };

    let result: Awaited<ReturnType<HyperVAdapter['inventory']>>;
    try {
      result = await this.adapter.inventory(dto.host, creds);
    } finally {
      // Drop references to the plaintext (JS strings cannot be wiped in place).
      creds.password = '';
      credential.secret = '';
    }
    if (!result.success || !result.data) {
      throw new Error(`Hyper-V discovery failed for ${dto.host}: ${result.error}`);
    }

    const { host: hyHost, vms, clusters } = result.data;

    // Everything below is one logical "record what we just discovered"
    // operation across three entity types (host, VMs, clusters) with a
    // delete-then-recreate step for VMs - wrapped in a transaction so a
    // failure partway through cannot leave the VM list wiped (deleted) but
    // not repopulated, or a host record with no matching VMs/clusters at all.
    return this.hostRepo.manager.transaction(async (manager) => {
    // Check for existing host
    let hostEntity = await manager.findOne(HyperVHostEntity, {
      where: { migrationProjectId: dto.migrationProjectId, hostname: hyHost.hostname },
    });

    if (hostEntity) {
      // Update existing
      Object.assign(hostEntity, {
        ipAddress: hyHost.ipAddress,
        fqdn: hyHost.fqdn,
        osVersion: hyHost.osVersion,
        osBuild: hyHost.osBuild,
        cpuSockets: hyHost.cpuSockets,
        cpuCoresPerSocket: hyHost.cpuCoresPerSocket,
        cpuLogicalProcessors: hyHost.cpuLogicalProcessors,
        cpuModel: hyHost.cpuModel,
        totalRamGb: hyHost.totalRamGb,
        freeRamGb: hyHost.freeRamGb,
        hypervVersion: hyHost.hypervVersion,
        clusterName: hyHost.clusterName,
        scvmmManaged: hyHost.scvmmManaged,
        numaNodes: hyHost.numaNodes,
        virtualSwitches: hyHost.virtualSwitches,
        storagePools: hyHost.storagePools,
        totalVMs: hyHost.totalVMs,
        runningVMs: hyHost.runningVMs,
        discoveredAt: new Date(),
      });
    } else {
      hostEntity = manager.create(HyperVHostEntity, {
        migrationProjectId: dto.migrationProjectId,
        hostname: hyHost.hostname,
        ipAddress: hyHost.ipAddress,
        fqdn: hyHost.fqdn,
        osVersion: hyHost.osVersion,
        osBuild: hyHost.osBuild,
        cpuSockets: hyHost.cpuSockets,
        cpuCoresPerSocket: hyHost.cpuCoresPerSocket,
        cpuLogicalProcessors: hyHost.cpuLogicalProcessors,
        cpuModel: hyHost.cpuModel,
        totalRamGb: hyHost.totalRamGb,
        freeRamGb: hyHost.freeRamGb,
        hypervVersion: hyHost.hypervVersion,
        clusterName: hyHost.clusterName,
        scvmmManaged: hyHost.scvmmManaged,
        numaNodes: hyHost.numaNodes,
        virtualSwitches: hyHost.virtualSwitches,
        storagePools: hyHost.storagePools,
        totalVMs: hyHost.totalVMs,
        runningVMs: hyHost.runningVMs,
        discoveredAt: new Date(),
        metadata: {},
      });
    }

    const savedHost = await manager.save(HyperVHostEntity, hostEntity);

    // Persist VMs
    await manager.delete(HyperVVMEntity, { hostId: savedHost.id });
    const vmEntities = vms.map((vm) =>
      manager.create(HyperVVMEntity, {
        migrationProjectId: dto.migrationProjectId,
        hostId: savedHost.id,
        vmName: vm.vmName,
        vmId: vm.vmId,
        generation: vm.generation,
        state: vm.state,
        cpuCount: vm.cpuCount,
        memoryAssignedGb: vm.memoryAssignedGb,
        memoryDemandGb: vm.memoryDemandGb,
        memoryDynamicMin: vm.memoryDynamicMin,
        memoryDynamicMax: vm.memoryDynamicMax,
        uptime: vm.uptime,
        integrationServicesVersion: vm.integrationServicesVersion,
        checkpointCount: vm.checkpointCount,
        replicationState: vm.replicationState,
        replicationHealth: vm.replicationHealth,
        virtualDisks: vm.virtualDisks,
        networkAdapters: vm.networkAdapters,
        guestOsType: vm.guestOsType,
        guestOsVersion: vm.guestOsVersion,
        ipAddresses: vm.ipAddresses,
        discoveredAt: new Date(),
      }),
    );
    await manager.save(HyperVVMEntity, vmEntities);

    // Persist clusters - batch-fetch every existing cluster this discovery
    // touches in one query instead of one findOne per cluster in the loop.
    const clusterNames = clusters.map((c) => c.clusterName);
    const existingClusters = clusterNames.length
      ? await manager.find(HyperVClusterEntity, {
          where: { migrationProjectId: dto.migrationProjectId, clusterName: In(clusterNames) },
        })
      : [];
    const existingClusterByName = new Map(existingClusters.map((c) => [c.clusterName, c]));

    const clusterEntities = clusters.map((cluster) => {
      const existing = existingClusterByName.get(cluster.clusterName);
      if (existing) {
        Object.assign(existing, {
          nodeCount: cluster.nodeCount,
          totalCpuCores: cluster.totalCpuCores,
          totalRamGb: cluster.totalRamGb,
          totalVMs: cluster.totalVMs,
          discoveredAt: new Date(),
        });
        return existing;
      }
      return manager.create(HyperVClusterEntity, {
        migrationProjectId: dto.migrationProjectId,
        clusterName: cluster.clusterName,
        fqdn: cluster.fqdn,
        nodeCount: cluster.nodeCount,
        csvPaths: cluster.csvPaths,
        quorumType: cluster.quorumType,
        totalCpuCores: cluster.totalCpuCores,
        totalRamGb: cluster.totalRamGb,
        totalVMs: cluster.totalVMs,
        discoveredAt: new Date(),
      });
    });
    if (clusterEntities.length) {
      await manager.save(HyperVClusterEntity, clusterEntities);
    }

    this.logger.log(`Hyper-V discovery complete for ${dto.host}: ${vms.length} VMs, ${clusters.length} clusters`);

    return { host: savedHost, vmsCount: vms.length, clustersCount: clusters.length };
    });
  }

  async getHosts(migrationProjectId: string): Promise<HyperVHostEntity[]> {
    return this.hostRepo.find({ where: { migrationProjectId }, order: { hostname: 'ASC' } });
  }

  async getVMs(migrationProjectId: string, hostId?: string): Promise<HyperVVMEntity[]> {
    const where: Record<string, string> = { migrationProjectId };
    if (hostId) where['hostId'] = hostId;
    return this.vmRepo.find({ where, order: { vmName: 'ASC' } });
  }

  async getClusters(migrationProjectId: string): Promise<HyperVClusterEntity[]> {
    return this.clusterRepo.find({ where: { migrationProjectId }, order: { clusterName: 'ASC' } });
  }
}
