// ProWinTech Migration Suite — migration-center — standalone server inventory service
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StandaloneServerEntity } from './entities/standalone-server.entity';
import { UpsertStandaloneServerDto } from './dto/upsert-standalone-server.dto';

@Injectable()
export class StandaloneInventoryService {
  private readonly logger = new Logger(StandaloneInventoryService.name);

  constructor(
    @InjectRepository(StandaloneServerEntity)
    private readonly serverRepo: Repository<StandaloneServerEntity>,
  ) {}

  async upsert(migrationProjectId: string, data: UpsertStandaloneServerDto): Promise<StandaloneServerEntity> {
    // Two layers of defense against mass assignment, not just one:
    // 1. `data` is a class-validator-decorated DTO (UpsertStandaloneServerDto)
    //    with no id/migrationProjectId/createdAt/updatedAt fields at all, so
    //    the global ValidationPipe's whitelist/forbidNonWhitelisted
    //    enforcement strips or rejects any such key — including
    //    prototype-pollution attempts like `__proto__` — before this method
    //    ever runs.
    // 2. Even so, this method never blanket `Object.assign`s the caller's
    //    object onto the entity; it copies only the explicit, known-safe
    //    fields below. That way a direct/internal caller of this method
    //    (bypassing HTTP/ValidationPipe entirely) still can't overwrite
    //    identity or ownership fields — `migrationProjectId` always comes
    //    from the explicit parameter, never from `data`.
    let server = await this.serverRepo.findOne({
      where: { migrationProjectId, hostname: data.hostname },
    });

    if (!server) {
      server = this.serverRepo.create({ migrationProjectId, hostname: data.hostname });
    }

    server.fqdn = data.fqdn;
    server.ipAddresses = data.ipAddresses ?? server.ipAddresses ?? [];
    server.macAddresses = data.macAddresses ?? server.macAddresses ?? [];
    server.osType = data.osType ?? server.osType;
    server.osName = data.osName ?? server.osName;
    server.osVersion = data.osVersion ?? server.osVersion;
    server.osBuild = data.osBuild;
    server.cpuModel = data.cpuModel ?? server.cpuModel;
    server.cpuCores = data.cpuCores ?? server.cpuCores;
    server.cpuLogicalProcessors = data.cpuLogicalProcessors ?? server.cpuLogicalProcessors;
    server.totalRamGb = data.totalRamGb ?? server.totalRamGb;
    server.totalDiskGb = data.totalDiskGb ?? server.totalDiskGb;
    server.disks = data.disks ?? server.disks ?? [];
    server.networkInterfaces = data.networkInterfaces ?? server.networkInterfaces ?? [];
    server.windowsRoles = data.windowsRoles ?? server.windowsRoles ?? [];
    server.windowsFeatures = data.windowsFeatures ?? server.windowsFeatures ?? [];
    server.installedSoftware = data.installedSoftware ?? server.installedSoftware ?? [];
    server.runningServices = data.runningServices ?? server.runningServices ?? [];
    server.scheduledTasks = data.scheduledTasks ?? server.scheduledTasks ?? [];
    server.certificates = data.certificates ?? server.certificates ?? [];
    server.localUsers = data.localUsers ?? server.localUsers ?? [];
    server.localGroups = data.localGroups ?? server.localGroups ?? [];
    server.networkShares = data.networkShares ?? server.networkShares ?? [];
    server.printers = data.printers ?? server.printers ?? [];
    server.iisConfig = data.iisConfig;
    server.sqlInstances = data.sqlInstances ?? server.sqlInstances ?? [];
    server.domain = data.domain;
    server.domainJoined = data.domainJoined ?? server.domainJoined ?? false;
    server.metadata = data.metadata ?? server.metadata ?? {};
    server.discoveredAt = new Date();

    const saved = await this.serverRepo.save(server);
    this.logger.log(`Standalone server upserted: ${saved.hostname}`);
    return saved;
  }

  async getServers(migrationProjectId: string, osType?: string): Promise<StandaloneServerEntity[]> {
    const where: Record<string, string> = { migrationProjectId };
    if (osType) where['osType'] = osType;
    return this.serverRepo.find({ where, order: { hostname: 'ASC' } });
  }

  async getServer(id: string): Promise<StandaloneServerEntity> {
    const server = await this.serverRepo.findOne({ where: { id } });
    if (!server) throw new NotFoundException(`Server ${id} not found`);
    return server;
  }

  async deleteServer(id: string): Promise<void> {
    await this.serverRepo.delete(id);
  }

  async getInventorySummary(migrationProjectId: string): Promise<{
    total: number;
    windows: number;
    linux: number;
    domainJoined: number;
    topRoles: string[];
    totalCpuCores: number;
    totalRamGb: number;
    totalDiskGb: number;
  }> {
    const servers = await this.getServers(migrationProjectId);
    const roleCounts: Record<string, number> = {};

    servers.forEach((s) => {
      (s.windowsRoles ?? []).forEach((r) => {
        roleCounts[r] = (roleCounts[r] ?? 0) + 1;
      });
    });

    const topRoles = Object.entries(roleCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([r]) => r);

    return {
      total: servers.length,
      windows: servers.filter((s) => s.osType === 'windows').length,
      linux: servers.filter((s) => s.osType === 'linux').length,
      domainJoined: servers.filter((s) => s.domainJoined).length,
      topRoles,
      totalCpuCores: servers.reduce((s, srv) => s + (srv.cpuCores ?? 0), 0),
      totalRamGb: servers.reduce((s, srv) => s + Number(srv.totalRamGb), 0),
      totalDiskGb: servers.reduce((s, srv) => s + Number(srv.totalDiskGb), 0),
    };
  }
}
