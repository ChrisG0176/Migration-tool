// ProWinTech Migration Suite — @pwt-ms/export-engine — DOCX generator
import {
  Document, Paragraph, Table, TableRow, TableCell,
  HeadingLevel, Packer, TextRun, WidthType, AlignmentType,
} from 'docx';
import type { InstallWizardOutputs, HandoffReportData, IncidentReportData } from './types';

function hdr(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel]) {
  return new Paragraph({ text, heading: level });
}

function makeRow(cells: string[], bold = false): TableRow {
  return new TableRow({
    children: cells.map(
      (c) =>
        new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: c, bold })] })],
        }),
    ),
  });
}

function makeTable(headers: string[], rows: string[][]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [makeRow(headers, true), ...rows.map((r) => makeRow(r))],
  });
}

export class DocxExporter {
  async generateInstallRunbook(data: InstallWizardOutputs): Promise<Buffer> {
    const doc = new Document({
      sections: [{
        children: [
          hdr('ProWinTech Migration Suite — Installation Runbook', HeadingLevel.TITLE),
          new Paragraph({ text: data.clientName + ' | ' + data.generatedAt.toISOString().split('T')[0], alignment: AlignmentType.CENTER }),
          hdr('IP Addressing Plan', HeadingLevel.HEADING_1),
          makeTable(
            ['Network', 'CIDR', 'Gateway', 'Purpose', 'VLAN'],
            data.subnets.map((s) => [s.network, '/' + s.cidr, s.gateway, s.purpose, String(s.vlanId ?? '')]),
          ),
          hdr('VLAN Scheme', HeadingLevel.HEADING_1),
          makeTable(
            ['ID', 'Name', 'Subnet', 'Purpose'],
            data.vlans.map((v) => [String(v.id), v.name, v.subnet, v.purpose]),
          ),
          hdr('Server Roles', HeadingLevel.HEADING_1),
          ...data.serverRoles.map((r) => new Paragraph({ text: r, bullet: { level: 0 } })),
          hdr('Firewall Rules', HeadingLevel.HEADING_1),
          makeTable(
            ['Direction', 'Protocol', 'Port', 'Source', 'Destination', 'Action'],
            data.firewallRules.map((f) => [f.direction, f.protocol, f.port, f.source, f.destination, f.action]),
          ),
        ],
      }],
    });
    return Packer.toBuffer(doc);
  }

  async generateHandoffReport(data: HandoffReportData): Promise<Buffer> {
    const doc = new Document({
      sections: [{
        children: [
          hdr('Client Handoff Report', HeadingLevel.TITLE),
          new Paragraph({ text: 'Client: ' + data.clientName }),
          new Paragraph({ text: 'Engineer: ' + data.engineer }),
          new Paragraph({ text: 'Completed: ' + data.completedAt.toISOString().split('T')[0] }),
          hdr('Wave Summary', HeadingLevel.HEADING_1),
          makeTable(
            ['Wave', 'Name', 'Status', 'Cutover'],
            data.waves.map((w) => [String(w.waveNumber), w.name, w.status, w.actualCutover?.toISOString().split('T')[0] ?? '-']),
          ),
          hdr('Asset Inventory', HeadingLevel.HEADING_1),
          new Paragraph({ text: 'Total assets migrated: ' + data.assets.length }),
          hdr('Known Issues', HeadingLevel.HEADING_1),
          ...data.knownIssues.map((i) => new Paragraph({ text: i, bullet: { level: 0 } })),
          hdr('Next Steps', HeadingLevel.HEADING_1),
          ...data.nextSteps.map((s) => new Paragraph({ text: s, bullet: { level: 0 } })),
        ],
      }],
    });
    return Packer.toBuffer(doc);
  }

  async generateIncidentReport(data: IncidentReportData): Promise<Buffer> {
    const doc = new Document({
      sections: [{
        children: [
          hdr('Incident Report', HeadingLevel.TITLE),
          new Paragraph({ text: 'Client: ' + data.clientName }),
          new Paragraph({ text: 'Engineer: ' + data.engineer }),
          new Paragraph({ text: 'Date: ' + data.createdAt.toISOString().split('T')[0] }),
          hdr('Symptom', HeadingLevel.HEADING_1),
          new Paragraph({ text: data.symptom }),
          hdr('Diagnostic Timeline', HeadingLevel.HEADING_1),
          makeTable(
            ['Tool', 'Input', 'Status', 'Duration (ms)'],
            data.timeline.map((t) => [t.tool, JSON.stringify(t.input).slice(0, 80), t.status, String(t.durationMs)]),
          ),
          hdr('Root Cause', HeadingLevel.HEADING_1),
          new Paragraph({ text: data.rootCause }),
          hdr('Resolution', HeadingLevel.HEADING_1),
          new Paragraph({ text: data.resolution }),
          hdr('Prevention Steps', HeadingLevel.HEADING_1),
          ...data.preventionSteps.map((s) => new Paragraph({ text: s, bullet: { level: 0 } })),
        ],
      }],
    });
    return Packer.toBuffer(doc);
  }
}
