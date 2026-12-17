// ProWinTech Migration Suite — dependency service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DependencyService } from '../src/dependency/dependency.service';
import { DependencyGraphEntity } from '../src/dependency/entities/dependency-graph.entity';
import type { DependencyNode, DependencyEdge } from '@pwt-ms/types';

const mockRepo = {
  create: jest.fn((v) => v),
  save: jest.fn((v) => Promise.resolve({ ...v, id: 'test-id', createdAt: new Date() })),
  findOne: jest.fn(),
};

describe('DependencyService', () => {
  let service: DependencyService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DependencyService,
        { provide: getRepositoryToken(DependencyGraphEntity), useValue: mockRepo },
      ],
    }).compile();
    service = module.get<DependencyService>(DependencyService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('buildGraph — circular dependency detection', () => {
    const makeNode = (id: string): DependencyNode => ({
      assetId: id, hostname: id, assetType: 'server',
      criticality: 'medium',
    });

    const makeEdge = (src: string, tgt: string): DependencyEdge => ({
      sourceId: src, targetId: tgt,
      dependencyType: 'network',
    });

    it('detects no cycles in a simple chain', async () => {
      const nodes = ['A', 'B', 'C'].map(makeNode);
      const edges = [makeEdge('A', 'B'), makeEdge('B', 'C')];

      const result = await service.buildGraph('p1', nodes, edges);
      expect(result.circularDependencies).toHaveLength(0);
    });

    it('merges optional discovery connection observations without duplicating manual edges', async () => {
      const nodes = ['A', 'B', 'C'].map(makeNode);
      const manual = [makeEdge('A', 'B')];
      const result = await service.buildGraph('observed', nodes, manual, [
        { sourceId: 'A', targetId: 'B', port: 443, protocol: 'tcp' },
        { sourceId: 'B', targetId: 'C', port: 5432, protocol: 'tcp', dependencyType: 'database', confidence: 0.9 },
      ]);
      expect(result.edges).toEqual(expect.arrayContaining([
        manual[0],
        expect.objectContaining({ sourceId: 'A', targetId: 'B', port: 443, protocol: 'tcp', dependencyType: 'network' }),
        expect.objectContaining({ sourceId: 'B', targetId: 'C', port: 5432, protocol: 'tcp', dependencyType: 'database' }),
      ]));
      expect(result.edges).toHaveLength(3);
    });

    it('detects a 2-node cycle', async () => {
      const nodes = ['A', 'B'].map(makeNode);
      const edges = [makeEdge('A', 'B'), makeEdge('B', 'A')];

      const result = await service.buildGraph('p1', nodes, edges);
      expect(result.circularDependencies.length).toBeGreaterThan(0);
    });

    it('detects a 3-node cycle', async () => {
      const nodes = ['A', 'B', 'C'].map(makeNode);
      const edges = [makeEdge('A', 'B'), makeEdge('B', 'C'), makeEdge('C', 'A')];

      const result = await service.buildGraph('p1', nodes, edges);
      expect(result.circularDependencies.length).toBeGreaterThan(0);
    });

    it('detects isolated nodes', async () => {
      const nodes = ['A', 'B', 'C', 'D'].map(makeNode);
      const edges = [makeEdge('A', 'B')]; // C and D are isolated

      const result = await service.buildGraph('p1', nodes, edges);
      expect(result.isolatedNodes).toContain('C');
      expect(result.isolatedNodes).toContain('D');
      expect(result.isolatedNodes).not.toContain('A');
      expect(result.isolatedNodes).not.toContain('B');
    });

    it('produces correct topological order waves', async () => {
      // A → C, B → C, C → D
      const nodes = ['A', 'B', 'C', 'D'].map(makeNode);
      const edges = [makeEdge('A', 'C'), makeEdge('B', 'C'), makeEdge('C', 'D')];

      const result = await service.buildGraph('p1', nodes, edges);

      // Graph is A, B (wave 1) → C (wave 2) → D (wave 3)
      mockRepo.findOne.mockResolvedValueOnce(result);
      const waves = await service.getMigrationOrder('p1');

      expect(waves.length).toBe(3);
      expect(waves[0]).toEqual(expect.arrayContaining(['A', 'B']));
      expect(waves[1]).toEqual(['C']);
      expect(waves[2]).toEqual(['D']);
    });
  });

  describe('getMigrationOrder', () => {
    it('scopes latest graph lookup by tenant', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await service.getLatest('project-a', 'tenant-a');
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { migrationProjectId: 'project-a', tenantId: 'tenant-a' },
        order: { createdAt: 'DESC' },
      });
    });

    it('returns empty array when no graph exists for the project', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      const result = await service.getMigrationOrder('no-such-project');
      expect(result).toEqual([]);
    });

    it('handles graph with circular deps in topological sort (breaks cycle gracefully)', async () => {
      const makeNode = (id: string): import('@pwt-ms/types').DependencyNode => ({
        assetId: id, hostname: id, assetType: 'server', criticality: 'medium',
      });
      const makeEdge = (s: string, t: string): import('@pwt-ms/types').DependencyEdge => ({
        sourceId: s, targetId: t, dependencyType: 'network',
      });
      const nodes = ['A', 'B'].map(makeNode);
      const edges = [makeEdge('A', 'B'), makeEdge('B', 'A')];
      const graph = await service.buildGraph('cyclic', nodes, edges);
      mockRepo.findOne.mockResolvedValueOnce(graph);
      const waves = await service.getMigrationOrder('cyclic');
      expect(Array.isArray(waves)).toBe(true);
    });

    it('covers the visited-node short-circuit in DFS', async () => {
      const makeNode = (id: string): import('@pwt-ms/types').DependencyNode => ({
        assetId: id, hostname: id, assetType: 'server', criticality: 'medium',
      });
      const makeEdge = (s: string, t: string): import('@pwt-ms/types').DependencyEdge => ({
        sourceId: s, targetId: t, dependencyType: 'network',
      });
      // Diamond shape: A→B, A→C, B→D, C→D — D is visited from B then C short-circuits
      const nodes = ['A', 'B', 'C', 'D'].map(makeNode);
      const edges = [makeEdge('A', 'B'), makeEdge('A', 'C'), makeEdge('B', 'D'), makeEdge('C', 'D')];
      const graph = await service.buildGraph('diamond', nodes, edges);
      mockRepo.findOne.mockResolvedValueOnce(graph);
      const waves = await service.getMigrationOrder('diamond');
      expect(waves.length).toBeGreaterThan(0);
    });

    it('handles edges referencing nodes not in the node list (covers ?. and ?? fallback branches)', async () => {
      // X and Y are not in the nodes array — exercises adj.get(?.)?.push, adj.get(??) ?? [],
      // inDegree.get(??) ?? 0, and adj.get(?.)?.forEach defensive paths
      const nodes = [
        { assetId: 'A', hostname: 'A', assetType: 'server' as const, criticality: 'medium' as const },
      ];
      const edges = [
        { sourceId: 'X', targetId: 'A', dependencyType: 'network' as const }, // X not in nodes
        { sourceId: 'A', targetId: 'Y', dependencyType: 'network' as const }, // Y not in nodes
      ];

      const graph = await service.buildGraph('exotic', nodes, edges);
      mockRepo.findOne.mockResolvedValueOnce(graph);
      const waves = await service.getMigrationOrder('exotic');

      expect(Array.isArray(waves)).toBe(true);
    });
  });
});
