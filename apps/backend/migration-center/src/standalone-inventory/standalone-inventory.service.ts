// ProWinTech Migration Suite — migration-center — standalone server inventory service
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StandaloneServerEntity } from './entities/standalone-server.entity';

@Injectable()
export class StandaloneInventoryService {
  private readonly logger = new Logger(StandaloneInventoryService.name);

  constructor(
    @InjectRepository(StandaloneServerEntity)
    private readonly serverRepo: Repository<StandaloneServerEntity>,
  ) {}

  async upsert(migrationProjectId: string, data: Partial<StandaloneServerEntity>): Promise<StandaloneServerEntity> {
    // `data` is a caller-controlled request body typed only as
    // `Partial<StandaloneServerEntity>` (not a class-validator-decorated
    // DTO), so NestJS's ValidationPipe has no runtime metatype to validate
    // or whitelist against and passes it through unchanged - previously
    // `Object.assign(server, data, ...)` let a caller overwrite `id` or
    // `migrationProjectId` on an existing row. Strip identity/ownership and
    // system-managed fields before merging; `migrationProjectId` is always
    // taken from the explicit parameter (as it already was for the create
    // branch), never from the request body.
    const { id: _id, migrationProjectId: _ignoredProjectId, createdAt: _createdAt, updatedAt: _updatedAt, ...safeData } = data;

    let server = await this.serverRepo.findOne({
      where: { migrationProjectId, hostname: safeData.hostname! },
    });

    if (server) {
      Object.assign(server, safeData, { discoveredAt: new Date() });
    } else {
      server = this.serverRepo.create({ ...safeData, migrationProjectId, discoveredAt: new Date() });
    }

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
      totalCpuCores: servers.reduce((s, srv) => s + srv.cpuCores, 0),
      totalRamGb: servers.reduce((s, srv) => s + Number(srv.totalRamGb), 0),
      totalDiskGb: servers.reduce((s, srv) => s + Number(srv.totalDiskGb), 0),
    };
  }
}
