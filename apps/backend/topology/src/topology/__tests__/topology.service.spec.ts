import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { TopologyService } from '../topology.service';
import { TopologySnapshotEntity } from '../entities/topology-snapshot.entity';

const mockRepo = {
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  delete: jest.fn(),
};

describe('TopologyService', () => {
  let service: TopologyService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TopologyService,
        { provide: getRepositoryToken(TopologySnapshotEntity), useValue: mockRepo },
      ],
    }).compile();
    service = module.get<TopologyService>(TopologyService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create()', () => {
    it('should call repo.save with the dto', async () => {
      const dto = { projectId: 'proj-1', name: 'snapshot-1', graphData: { nodes: [], edges: [] } } as any;
      const saved = { id: 'snap-1', ...dto };
      mockRepo.save.mockResolvedValue(saved);

      const result = await service.create(dto);

      expect(mockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj-1' }));
      expect(result).toBe(saved);
    });
  });

  describe('findAll()', () => {
    it('should return all snapshots for a project ordered by createdAt DESC', async () => {
      const snaps = [{ id: 'a' }, { id: 'b' }];
      mockRepo.find.mockResolvedValue(snaps);

      const result = await service.findAll('proj-1');

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { projectId: 'proj-1' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toBe(snaps);
    });
  });

  describe('findOne()', () => {
    it('should return snapshot when found', async () => {
      const snap = { id: 'snap-1', projectId: 'proj-1' };
      mockRepo.findOne.mockResolvedValue(snap);

      const result = await service.findOne('snap-1');

      expect(result).toBe(snap);
    });

    it('should throw NotFoundException when snapshot not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('nonexistent')).rejects.toThrow(NotFoundException);
      await expect(service.findOne('nonexistent')).rejects.toThrow('Snapshot not found');
    });
  });

  describe('remove()', () => {
    it('should call repo.delete and return deleted id', async () => {
      mockRepo.delete.mockResolvedValue({ affected: 1 });

      const result = await service.remove('snap-1');

      expect(mockRepo.delete).toHaveBeenCalledWith('snap-1');
      expect(result).toEqual({ deleted: 'snap-1' });
    });
  });

  describe('diff()', () => {
    it('should return diff structure with both snapshots', async () => {
      const snapA = { id: 'a', graphData: {} };
      const snapB = { id: 'b', graphData: {} };
      mockRepo.findOne
        .mockResolvedValueOnce(snapA)
        .mockResolvedValueOnce(snapB);

      const result = await service.diff('a', 'b');

      expect(result.snapshotA).toBe('a');
      expect(result.snapshotB).toBe('b');
      expect(result.nodesDiff).toEqual({ added: [], removed: [], changed: [] });
      expect(result.edgesDiff).toEqual({ added: [], removed: [], changed: [] });
      expect(result.snapshots.a).toBe(snapA);
      expect(result.snapshots.b).toBe(snapB);
    });

    it('should throw NotFoundException if either snapshot is missing', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.diff('a', 'missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('exportDiagram()', () => {
    it('should return export result with snapshotId and format', async () => {
      const snap = { id: 'snap-1', graphData: { nodes: [{ id: '1' }] } };
      mockRepo.findOne.mockResolvedValue(snap);

      const result = await service.exportDiagram('snap-1', 'png');

      expect(result.snapshotId).toBe('snap-1');
      expect(result.format).toBe('png');
      expect(result.message).toBe('Export queued');
      expect(result.data).toBe(snap.graphData);
    });

    it('should throw NotFoundException for unknown snapshot', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.exportDiagram('bad-id', 'png')).rejects.toThrow(NotFoundException);
    });
  });
});
