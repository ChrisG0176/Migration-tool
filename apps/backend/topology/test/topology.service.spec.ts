// ProWinTech Migration Suite — topology service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { TopologyService } from '../src/topology/topology.service';
import { TopologySnapshotEntity } from '../src/topology/entities/topology-snapshot.entity';

const makeRepo = () => ({
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  delete: jest.fn(),
});

describe('TopologyService', () => {
  let service: TopologyService;
  let repo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    repo = makeRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TopologyService,
        { provide: getRepositoryToken(TopologySnapshotEntity), useValue: repo },
      ],
    }).compile();
    service = module.get<TopologyService>(TopologyService);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('create()', () => {
    it('should save a new snapshot and return it', async () => {
      const dto = { projectId: 'proj-1', label: 'Before migration', snapshotType: 'checkpoint' as const, graphData: {} };
      const saved = { id: 'snap-1', ...dto, createdAt: new Date() } as unknown as TopologySnapshotEntity;
      repo.save.mockResolvedValue(saved);
      const result = await service.create(dto);
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj-1', label: 'Before migration' }));
      expect(result.id).toBe('snap-1');
    });
  });

  describe('findAll()', () => {
    it('should return snapshots for a project ordered DESC', async () => {
      const snaps = [{ id: 'snap-1' }, { id: 'snap-2' }] as TopologySnapshotEntity[];
      repo.find.mockResolvedValue(snaps);
      const result = await service.findAll('proj-1');
      expect(repo.find).toHaveBeenCalledWith({ where: { projectId: 'proj-1' }, order: { createdAt: 'DESC' } });
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return snapshot when found', async () => {
      const snap = { id: 'snap-1' } as TopologySnapshotEntity;
      repo.findOne.mockResolvedValue(snap);
      const result = await service.findOne('snap-1');
      expect(result.id).toBe('snap-1');
    });

    it('should throw NotFoundException when snapshot not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove()', () => {
    it('should delete snapshot and return deleted id', async () => {
      repo.delete.mockResolvedValue({ affected: 1 });
      const result = await service.remove('snap-1');
      expect(repo.delete).toHaveBeenCalledWith('snap-1');
      expect(result).toEqual({ deleted: 'snap-1' });
    });
  });

  describe('diff()', () => {
    it('should return diff structure for two snapshots', async () => {
      const snapA = { id: 'snap-a', graphData: { nodes: [], edges: [] } } as unknown as TopologySnapshotEntity;
      const snapB = { id: 'snap-b', graphData: { nodes: [], edges: [] } } as unknown as TopologySnapshotEntity;
      repo.findOne.mockResolvedValueOnce(snapA).mockResolvedValueOnce(snapB);
      const result = await service.diff('snap-a', 'snap-b');
      expect(result.snapshotA).toBe('snap-a');
      expect(result.snapshotB).toBe('snap-b');
      expect(result.nodesDiff).toHaveProperty('added');
      expect(result.nodesDiff).toHaveProperty('removed');
      expect(result.nodesDiff).toHaveProperty('changed');
    });

    it('should throw NotFoundException when one snapshot does not exist', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.diff('missing', 'snap-b')).rejects.toThrow(NotFoundException);
    });
  });

  describe('exportDiagram()', () => {
    it('should return export response with graphData', async () => {
      const snap = { id: 'snap-1', graphData: { nodes: [{ id: 'n1' }] } } as unknown as TopologySnapshotEntity;
      repo.findOne.mockResolvedValue(snap);
      const result = await service.exportDiagram('snap-1', 'svg');
      expect(result.snapshotId).toBe('snap-1');
      expect(result.format).toBe('svg');
      expect(result.data).toEqual(snap.graphData);
    });
  });
});