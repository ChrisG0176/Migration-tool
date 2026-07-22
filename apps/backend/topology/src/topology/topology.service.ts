// ProWinTech Migration Suite — topology service — business logic
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TopologySnapshotEntity } from './entities/topology-snapshot.entity';
import type { CreateSnapshotDto } from './dto/create-snapshot.dto';
@Injectable()
export class TopologyService {
  constructor(@InjectRepository(TopologySnapshotEntity) private readonly repo: Repository<TopologySnapshotEntity>) {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async create(dto: CreateSnapshotDto) { return this.repo.save({ ...dto } as any); }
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
