// ProWinTech Migration Suite — @pwt-ms/export-engine — draw.io XML exporter
import type { TopologyGraph, AssetType } from '@pwt-ms/types';

const SHAPE_MAP: Partial<Record<AssetType, string>> = {
  'server-windows': 'shape=mxgraph.cisco.servers.standard_server',
  'server-linux': 'shape=mxgraph.cisco.servers.standard_server',
  'vm-vmware': 'shape=mxgraph.vmware.virtual_machine',
  'vm-hyperv': 'shape=mxgraph.vmware.virtual_machine',
  'vm-proxmox': 'shape=mxgraph.vmware.virtual_machine',
  'router': 'shape=mxgraph.cisco.routers.router',
  'switch-l2': 'shape=mxgraph.cisco.switches.workgroup_switch',
  'switch-l3': 'shape=mxgraph.cisco.switches.layer_3_switch',
  'firewall': 'shape=mxgraph.cisco.firewalls.firewall',
  'storage-nas': 'shape=mxgraph.cisco.storage.disk_array',
  'storage-san': 'shape=mxgraph.cisco.storage.storage_array',
  'dns-zone': 'shape=mxgraph.cisco.servers.dns_server',
  'ad-domain': 'shape=mxgraph.cisco.servers.directory_server',
  'cloud-vm': 'shape=mxgraph.azure.virtual_machine',
  'cloud-vnet': 'shape=mxgraph.azure.virtual_network',
};

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export class DrawioExporter {
  fromTopologyGraph(graph: TopologyGraph): string {
    const idMap = new Map(graph.nodes.map((n, i) => [n.id, i + 2] as [string, number]));
    const nodeCells = graph.nodes.map((n) => {
      const cellId = idMap.get(n.id) ?? 2;
      const style = (SHAPE_MAP[n.type] ?? 'rounded=1') + ';html=1;';
      return '<mxCell id="' + cellId + '" value="' + escXml(n.label) + '" style="' + style + '" vertex="1" parent="1"><mxGeometry x="' + n.position.x + '" y="' + n.position.y + '" width="80" height="60" as="geometry"/></mxCell>';
    });
    const edgeCells = graph.edges.map((e, i) => {
      const src = idMap.get(e.source) ?? 0;
      const tgt = idMap.get(e.target) ?? 0;
      return '<mxCell id="edge' + i + '" value="' + escXml(e.data.protocol ?? '') + '" style="edgeStyle=orthogonalEdgeStyle;" edge="1" source="' + src + '" target="' + tgt + '" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>';
    });
    return '<?xml version="1.0" encoding="UTF-8"?><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' + [...nodeCells, ...edgeCells].join('') + '</root></mxGraphModel>';
  }
}
