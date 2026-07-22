// ProWinTech Migration Suite — migration-center — Hyper-V inventory service
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import { HyperVVMEntity } from './entities/hyperv-vm.entity';
import { HyperVClusterEntity } from './entities/hyperv-cluster.entity';
import { DiscoverHyperVDto } from './dto/discover-hyperv.dto';
import { HyperVAdapter } from '@pwt-ms/discovery-adapters';
import type { HyperVCredentials } from '@pwt-ms/discovery-adapters';

@Injectable()
export class HyperVInventoryService {
  private readonly logger = new Logger(HyperVInventoryService.name);
  private readonly adapter = new HyperVAdapter();

  constructor(
    @InjectRepository(HyperVHostEntity) private readonly hostRepo: Repository<HyperVHostEntity>,
    @InjectRepository(HyperVVMEntity) private readonly vmRepo: Repository<HyperVVMEntity>,
    @InjectRepository(HyperVClusterEntity) private readonly clusterRepo: Repository<HyperVClusterEntity>,
    @InjectQueue('hyperv-discovery') private readonly discoveryQueue: Queue,
  ) {}

  async enqueueDiscovery(dto: DiscoverHyperVDto): Promise<{ jobId: string }> {
    const job = await this.discoveryQueue.add('discover-host', dto, { attempts: 2, backoff: 5000 });
    this.logger.log(`Hyper-V discovery queued for ${dto.host}, jobId=${job.id}`);
    return { jobId: String(job.id) };
  }

  async discoverAndPersist(dto: DiscoverHyperVDto): Promise<{
    host: HyperVHostEntity;
    vmsCount: number;
    clustersCount: number;
  }> {
    this.logger.log(`Starting Hyper-V discovery for ${dto.host}`);

    const creds: HyperVCredentials = {
      username: dto.username,
      password: dto.password,
      domain: dto.domain,
      winrmPort: dto.winrmPort,
      winrmScheme: dto.winrmScheme,
      verifyCert: dto.ignoreSslErrors !== undefined ? !dto.ignoreSslErrors : undefined,
    };

    const result = await this.adapter.inventory(dto.host, creds);
    if (!result.success || !result.data) {
      throw new Error(`Hyper-V discovery failed for ${dto.host}: ${result.error}`);
    }

    const { host: hyHost, vms, clusters } = result.data;

    // Check for existing host
    let hostEntity = await this.hostRepo.findOne({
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
      hostEntity = this.hostRepo.create({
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

    const savedHost = await this.hostRepo.save(hostEntity);

    // Persist VMs
    await this.vmRepo.delete({ hostId: savedHost.id });
    const vmEntities = vms.map((vm) =>
      this.vmRepo.create({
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
    await this.vmRepo.save(vmEntities);

    // Persist clusters
    for (const cluster of clusters) {
      let clusterEntity = await this.clusterRepo.findOne({
        where: { migrationProjectId: dto.migrationProjectId, clusterName: cluster.clusterName },
      });
      if (!clusterEntity) {
        clusterEntity = this.clusterRepo.create({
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
      } else {
        Object.assign(clusterEntity, {
          nodeCount: cluster.nodeCount,
          totalCpuCores: cluster.totalCpuCores,
          totalRamGb: cluster.totalRamGb,
          totalVMs: cluster.totalVMs,
          discoveredAt: new Date(),
        });
      }
      await this.clusterRepo.save(clusterEntity);
    }

    this.logger.log(`Hyper-V discovery complete for ${dto.host}: ${vms.length} VMs, ${clusters.length} clusters`);

    return { host: savedHost, vmsCount: vms.length, clustersCount: clusters.length };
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
