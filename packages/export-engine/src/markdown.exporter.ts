// ProWinTech Migration Suite — @pwt-ms/export-engine — Markdown topology exporter
import type { TopologyGraph } from '@pwt-ms/types';

export class MarkdownExporter {
  fromTopologyGraph(graph: TopologyGraph): string {
    const nodeRows = graph.nodes.map(
      (n) => '| ' + n.id + ' | ' + n.label + ' | ' + n.type + ' | ' + (n.data.ip ?? '-') + ' |',
    );
    const edgeRows = graph.edges.map(
      (e) => '| ' + e.source + ' | ' + e.target + ' | ' + (e.data.protocol ?? '-') + ' | ' + (e.data.port ?? '-') + ' | ' + (e.data.encrypted === true ? 'Yes' : 'No') + ' |',
    );
    return [
      '# Topology Export',
      '',
      '## Nodes',
      '',
      '| ID | Label | Type | IP |',
      '|---|---|---|---|',
      ...nodeRows,
      '',
      '## Connections',
      '',
      '| Source | Target | Protocol | Port | Encrypted |',
      '|---|---|---|---|---|',
      ...edgeRows,
    ].join('\n');
  }
}
