import { Test, TestingModule } from '@nestjs/testing';
import { TopologyController } from '../topology.controller';
import { TopologyService } from '../topology.service';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  remove: jest.fn(),
  diff: jest.fn(),
  exportDiagram: jest.fn(),
};

describe('TopologyController', () => {
  let controller: TopologyController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TopologyController],
      providers: [{ provide: TopologyService, useValue: mockService }],
    }).compile();
    controller = module.get<TopologyController>(TopologyController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('health()', () => {
    it('should return status ok with service name', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('topology');
      expect(typeof result.uptime).toBe('number');
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });
  });

  describe('create()', () => {
    it('should delegate to service.create and return result', async () => {
      const dto = { projectId: 'proj-1', name: 'snap', graphData: {} } as any;
      const created = { id: 'snap-1', ...dto };
      mockService.create.mockResolvedValue(created);

      const result = await controller.create(dto);

      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result).toBe(created);
    });
  });

  describe('findAll()', () => {
    it('should delegate to service.findAll with projectId', async () => {
      const snaps = [{ id: 'a' }, { id: 'b' }];
      mockService.findAll.mockResolvedValue(snaps);

      const result = await controller.findAll('proj-1');

      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(snaps);
    });
  });

  describe('findOne()', () => {
    it('should delegate to service.findOne with id', async () => {
      const snap = { id: 'snap-1' };
      mockService.findOne.mockResolvedValue(snap);

      const result = await controller.findOne('snap-1');

      expect(mockService.findOne).toHaveBeenCalledWith('snap-1');
      expect(result).toBe(snap);
    });
  });

  describe('remove()', () => {
    it('should delegate to service.remove with id', async () => {
      mockService.remove.mockResolvedValue({ deleted: 'snap-1' });

      const result = await controller.remove('snap-1');

      expect(mockService.remove).toHaveBeenCalledWith('snap-1');
      expect(result).toEqual({ deleted: 'snap-1' });
    });
  });

  describe('diff()', () => {
    it('should delegate to service.diff with both snapshot ids', async () => {
      const diffResult = { snapshotA: 'a', snapshotB: 'b', nodesDiff: {}, edgesDiff: {} };
      mockService.diff.mockResolvedValue(diffResult);

      const result = await controller.diff('a', 'b');

      expect(mockService.diff).toHaveBeenCalledWith('a', 'b');
      expect(result).toBe(diffResult);
    });
  });

  describe('export()', () => {
    it('should delegate to service.exportDiagram', async () => {
      const exportResult = { snapshotId: 'snap-1', format: 'png', message: 'Export queued', data: {} };
      mockService.exportDiagram.mockResolvedValue(exportResult);

      const result = await controller.export({ snapshotId: 'snap-1', format: 'png' });

      expect(mockService.exportDiagram).toHaveBeenCalledWith('snap-1', 'png');
      expect(result).toBe(exportResult);
    });
  });
});
