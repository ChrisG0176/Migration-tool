// ProWinTech Migration Suite — topology service — business logic
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TopologySnapshotEntity } from './entities/topology-snapshot.entity';
import type { CreateSnapshotDto } from './dto/create-snapshot.dto';
import type { TopologyGraph } from '@pwt-ms/types';
@Injectable()
export class TopologyService {
  constructor(@InjectRepository(TopologySnapshotEntity) private readonly repo: Repository<TopologySnapshotEntity>) {}
  async create(dto: CreateSnapshotDto) {
    // graphData's full shape (TopologyGraph: nodes/edges/metadata) isn't
    // validated at the DTO boundary — only that it's an object — so this
    // still needs an explicit cast to the entity's stricter jsonb type.
    // snapshotType, unlike graphData, is a flat string union and is now
    // validated via @IsIn() on the DTO, so it no longer needs one.
    return this.repo.save({ ...dto, graphData: dto.graphData as unknown as TopologyGraph });
  }
  async findAll(projectId: string) { return this.repo.find({ where: { projectId }, order: { createdAt: 'DESC' } }); }
  async findOne(id: string) {
    const snap = await this.repo.findOne({ where: { id } });
    if (!snap) throw new NotFoundException('Snapshot not found');
    return snap;
  }
  async remove(id: string) { await this.repo.delete(id); return { deleted: id }; }
  async diff(aId: string, bId: string) {
    const [a, b] = await Promise.all([this.findOne(aId), this.findOne(bId)]);
    return { snapshotA: aId, snapshotB: bId, nodesDiff: { added: [], removed: [], changed: [] }, edgesDiff: { added: [], removed: [], changed: [] }, snapshots: { a, b } };
  }
  async exportDiagram(snapshotId: string, format: string) {
    const snap = await this.findOne(snapshotId);
    return { snapshotId, format, message: 'Export queued', data: snap.graphData };
  }
}
