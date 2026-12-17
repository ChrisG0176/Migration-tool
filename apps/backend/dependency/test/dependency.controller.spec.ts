import { Test, TestingModule } from '@nestjs/testing';
import { DependencyController } from '../src/dependency/dependency.controller';
import { DependencyService } from '../src/dependency/dependency.service';

const mockService = {
  buildGraph: jest.fn(),
  getLatest: jest.fn(),
  getMigrationOrder: jest.fn(),
};

describe('DependencyController', () => {
  let controller: DependencyController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DependencyController],
      providers: [{ provide: DependencyService, useValue: mockService }],
    }).compile();
    controller = module.get<DependencyController>(DependencyController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  it('propagates the authenticated tenant to graph writes and reads', async () => {
    mockService.buildGraph.mockResolvedValue({ id: 'g-tenant' });
    mockService.getLatest.mockResolvedValue({ id: 'g-tenant' });
    mockService.getMigrationOrder.mockResolvedValue([]);

    await controller.buildGraph('proj-1', { nodes: [], edges: [] }, 'tenant-a');
    await controller.getLatest('proj-1', 'tenant-a');
    await controller.getMigrationOrder('proj-1', 'tenant-a');

    expect(mockService.buildGraph).toHaveBeenCalledWith('proj-1', [], [], [], 'tenant-a');
    expect(mockService.getLatest).toHaveBeenCalledWith('proj-1', 'tenant-a');
    expect(mockService.getMigrationOrder).toHaveBeenCalledWith('proj-1', 'tenant-a');
  });

  describe('buildGraph()', () => {
    it('should delegate to service.buildGraph', async () => {
      const graph = { id: 'g-1', migrationProjectId: 'proj-1', nodes: [], edges: [] };
      mockService.buildGraph.mockResolvedValue(graph);
      const result = await controller.buildGraph('proj-1', { nodes: [], edges: [] });
      expect(mockService.buildGraph).toHaveBeenCalledWith('proj-1', [], [], []);
      expect(result.id).toBe('g-1');
    });
  });

  describe('getLatest()', () => {
    it('should return the latest graph for a project', async () => {
      const graph = { id: 'g-1', migrationProjectId: 'proj-1' };
      mockService.getLatest.mockResolvedValue(graph);
      const result = await controller.getLatest('proj-1');
      expect(mockService.getLatest).toHaveBeenCalledWith('proj-1');
      expect(result).toMatchObject({ id: 'g-1' });
    });
  });

  describe('getMigrationOrder()', () => {
    it('should return wave order for a project', async () => {
      const waves = [['A', 'B'], ['C'], ['D']];
      mockService.getMigrationOrder.mockResolvedValue(waves);
      const result = await controller.getMigrationOrder('proj-1');
      expect(mockService.getMigrationOrder).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(3);
    });
  });
});
