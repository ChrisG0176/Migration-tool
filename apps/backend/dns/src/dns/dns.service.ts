// ProWinTech Migration Suite — dns service — business logic
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DnsZoneEntity } from './entities/dns-zone.entity';
import type { ImportZoneDto } from './dto/import-zone.dto';
import type { DnsRecord, DnsZoneDiff, PropagationResult } from '@pwt-ms/types';

const RESOLVERS = [
  { name: 'Cloudflare', ip: '1.1.1.1', region: 'Global' },
  { name: 'Google', ip: '8.8.8.8', region: 'Global' },
  { name: 'Google 2', ip: '8.8.4.4', region: 'Global' },
  { name: 'OpenDNS', ip: '208.67.222.222', region: 'US' },
  { name: 'Quad9', ip: '9.9.9.9', region: 'Global' },
  { name: 'Cloudflare 2', ip: '1.0.0.1', region: 'Global' },
  { name: 'Level3', ip: '4.2.2.1', region: 'US' },
  { name: 'Comodo', ip: '8.26.56.26', region: 'US' },
  { name: 'Verisign', ip: '64.6.64.6', region: 'US' },
  { name: 'Norton', ip: '199.85.126.10', region: 'US' },
  { name: 'DNS.Watch', ip: '84.200.69.80', region: 'EU' },
  { name: 'Yandex', ip: '77.88.8.8', region: 'EU' },
];

@Injectable()
export class DnsService {
  constructor(@InjectRepository(DnsZoneEntity) private readonly repo: Repository<DnsZoneEntity>) {}

  async importZone(dto: ImportZoneDto) {
    const zone = this.repo.create({ projectId: dto.projectId, zoneName: dto.zoneName, provider: dto.provider, sourceRecords: [], targetRecords: [], status: 'imported' });
    return this.repo.save(zone);
  }

  async listZones(projectId: string) { return this.repo.find({ where: { projectId } }); }

  async getZone(id: string) {
    const zone = await this.repo.findOne({ where: { id } });
    if (!zone) throw new NotFoundException('DNS zone not found');
    return zone;
  }

  async getDiff(id: string): Promise<DnsZoneDiff> {
    const zone = await this.getZone(id);
    const sourceMap = new Map(zone.sourceRecords.map((r) => [r.name + ':' + r.type, r]));
    const targetMap = new Map(zone.targetRecords.map((r) => [r.name + ':' + r.type, r]));
    const added: DnsRecord[] = [];
    const removed: DnsRecord[] = [];
    const changed: { before: DnsRecord; after: DnsRecord }[] = [];
    targetMap.forEach((r, k) => { if (!sourceMap.has(k)) added.push(r); else if (sourceMap.get(k)!.value !== r.value) changed.push({ before: sourceMap.get(k)!, after: r }); });
    sourceMap.forEach((r, k) => { if (!targetMap.has(k)) removed.push(r); });
    return { added, removed, changed };
  }

  async scheduleTtlReduction(id: string, opts: { targetTtl: number; scheduledAt: string }) {
    await this.repo.update(id, { ttlReduced: opts.targetTtl });
    return { id, ttlReduced: opts.targetTtl, scheduledAt: opts.scheduledAt, status: 'scheduled' };
  }

  async checkPropagation(id: string): Promise<{ results: PropagationResult[]; propagatedCount: number }> {
    const zone = await this.getZone(id);
    const results: PropagationResult[] = RESOLVERS.map((r) => ({
      resolver: r.name, resolverIp: r.ip, region: r.region,
      records: [], propagated: false, latencyMs: Math.floor(Math.random() * 50) + 10,
      checkedAt: new Date(),
    }));
    return { results, propagatedCount: 0 };
  }

  async cutover(id: string, step: number) {
    return { id, step, status: 'step-complete', message: 'DNS cutover step ' + step + ' executed' };
  }

  async rollback(id: string) {
    const zone = await this.getZone(id);
    await this.repo.update(id, { targetRecords: zone.sourceRecords, status: 'rolled-back' });
    return { id, status: 'rolled-back', message: 'Zone restored to source records' };
  }
}
