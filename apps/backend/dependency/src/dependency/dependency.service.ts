// ProWinTech Migration Suite — dependency service
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DependencyGraphEntity } from './entities/dependency-graph.entity';
import type { DependencyNode, DependencyEdge, DependencyConnectionObservation } from '@pwt-ms/types';

@Injectable()
export class DependencyService {
  private readonly logger = new Logger(DependencyService.name);

  constructor(
    @InjectRepository(DependencyGraphEntity)
    private readonly repo: Repository<DependencyGraphEntity>,
  ) {}

  async buildGraph(
    migrationProjectId: string,
    nodes: DependencyNode[],
    edges: DependencyEdge[],
    connections: DependencyConnectionObservation[] = [],
    tenantId?: string,
  ): Promise<DependencyGraphEntity> {
    const graphEdges = this.mergeObservedConnections(edges, connections);
    const circular = this.detectCircularDependencies(nodes, graphEdges);
    const isolated = this.detectIsolatedNodes(nodes, graphEdges);

    const entity = this.repo.create({
      migrationProjectId,
      tenantId: tenantId ?? null,
      nodes,
      edges: graphEdges,
      circularDependencies: circular,
      isolatedNodes: isolated,
      generatedAt: new Date(),
    });

    const saved = await this.repo.save(entity);
    this.logger.log(`Dependency graph built for project ${migrationProjectId}: ${nodes.length} nodes, ${edges.length} edges, ${circular.length} circular deps`);
    return saved;
  }

  private mergeObservedConnections(edges: DependencyEdge[], connections: DependencyConnectionObservation[]): DependencyEdge[] {
    const merged = [...edges];
    const keys = new Set(merged.map((edge) => `${edge.sourceId}|${edge.targetId}|${edge.port ?? ''}|${edge.protocol ?? ''}`));
    for (const connection of connections) {
      const key = `${connection.sourceId}|${connection.targetId}|${connection.port ?? ''}|${connection.protocol ?? ''}`;
      if (keys.has(key)) continue;
      keys.add(key);
      merged.push({
        sourceId: connection.sourceId,
        targetId: connection.targetId,
        dependencyType: connection.dependencyType ?? 'network',
        port: connection.port,
        protocol: connection.protocol,
        description: connection.confidence === undefined ? 'Observed by discovery' : `Observed by discovery (confidence ${connection.confidence})`,
      });
    }
    return merged;
  }

  async getLatest(migrationProjectId: string, tenantId?: string): Promise<DependencyGraphEntity | null> {
    return this.repo.findOne({ where: { migrationProjectId, ...(tenantId ? { tenantId } : {}) }, order: { createdAt: 'DESC' } });
  }

  async getMigrationOrder(migrationProjectId: string, tenantId?: string): Promise<string[][]> {
    const graph = await this.getLatest(migrationProjectId, tenantId);
    if (!graph) return [];
    return this.topologicalSort(graph.nodes, graph.edges);
  }

  private detectCircularDependencies(nodes: DependencyNode[], edges: DependencyEdge[]): string[][] {
    const adj: Map<string, string[]> = new Map();
    nodes.forEach((n) => adj.set(n.assetId, []));
    edges.forEach((e) => adj.get(e.sourceId)?.push(e.targetId));

    const cycles: string[][] = [];
    const visited = new Set<string>();
    const stack = new Set<string>();
    const path: string[] = [];

    const dfs = (nodeId: string): void => {
      if (stack.has(nodeId)) {
        const idx = path.indexOf(nodeId);
        cycles.push([...path.slice(idx), nodeId]);
        return;
      }
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      stack.add(nodeId);
      path.push(nodeId);
      for (const neighbour of (adj.get(nodeId) ?? [])) dfs(neighbour);
      stack.delete(nodeId);
      path.pop();
    };

    nodes.forEach((n) => dfs(n.assetId));
    return cycles;
  }

  private detectIsolatedNodes(nodes: DependencyNode[], edges: DependencyEdge[]): string[] {
    const connected = new Set<string>();
    edges.forEach((e) => { connected.add(e.sourceId); connected.add(e.targetId); });
    return nodes.filter((n) => !connected.has(n.assetId)).map((n) => n.assetId);
  }

  private topologicalSort(nodes: DependencyNode[], edges: DependencyEdge[]): string[][] {
    const inDegree: Map<string, number> = new Map();
    const adj: Map<string, string[]> = new Map();

    nodes.forEach((n) => { inDegree.set(n.assetId, 0); adj.set(n.assetId, []); });
    edges.forEach((e) => {
      adj.get(e.sourceId)?.push(e.targetId);
      inDegree.set(e.targetId, (inDegree.get(e.targetId) ?? 0) + 1);
    });

    const waves: string[][] = [];
    let remaining = nodes.map((n) => n.assetId);

    while (remaining.length > 0) {
      const wave = remaining.filter((id) => (inDegree.get(id) ?? 0) === 0);
      if (wave.length === 0) break; // Circular deps remain — skip
      waves.push(wave);
      wave.forEach((id) => {
        adj.get(id)?.forEach((dep) => inDegree.set(dep, (inDegree.get(dep) ?? 1) - 1));
      });
      remaining = remaining.filter((id) => !wave.includes(id));
    }

    return waves;
  }
}
