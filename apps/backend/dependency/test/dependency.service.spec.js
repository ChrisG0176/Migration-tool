"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// ProWinTech Migration Suite — dependency service — unit tests
const testing_1 = require("@nestjs/testing");
const typeorm_1 = require("@nestjs/typeorm");
const dependency_service_1 = require("../src/dependency/dependency.service");
const dependency_graph_entity_1 = require("../src/dependency/entities/dependency-graph.entity");
const mockRepo = {
    create: jest.fn((v) => v),
    save: jest.fn((v) => Promise.resolve({ ...v, id: 'test-id', createdAt: new Date() })),
    findOne: jest.fn(),
};
describe('DependencyService', () => {
    let service;
    beforeEach(async () => {
        const module = await testing_1.Test.createTestingModule({
            providers: [
                dependency_service_1.DependencyService,
                { provide: (0, typeorm_1.getRepositoryToken)(dependency_graph_entity_1.DependencyGraphEntity), useValue: mockRepo },
            ],
        }).compile();
        service = module.get(dependency_service_1.DependencyService);
        jest.clearAllMocks();
    });
    it('should be defined', () => {
        expect(service).toBeDefined();
    });
    describe('buildGraph — circular dependency detection', () => {
        const makeNode = (id) => ({
            assetId: id, assetName: id, assetType: 'server',
            criticality: 'medium', environment: 'prod',
        });
        const makeEdge = (src, tgt) => ({
            sourceId: src, targetId: tgt,
            dependencyType: 'runtime', direction: 'outbound',
            strength: 'strong',
        });
        it('detects no cycles in a simple chain', async () => {
            const nodes = ['A', 'B', 'C'].map(makeNode);
            const edges = [makeEdge('A', 'B'), makeEdge('B', 'C')];
            const result = await service.buildGraph('p1', nodes, edges);
            expect(result.circularDependencies).toHaveLength(0);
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
});
