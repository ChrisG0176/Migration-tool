// ProWinTech Migration Suite — @pwt-ms/export-engine — PDF report generator (pdfkit)
import PDFDocument from 'pdfkit';
import type {
  InfrastructureInventoryReportData,
  MigrationPlanReportData,
  ValidationResultsReportData,
  RiskReportData,
  ExecutiveSummaryReportData,
  TechnicalSummaryReportData,
} from './types';

const BRAND_COLOR = '#2563eb';
const DANGER_COLOR = '#dc2626';
const SUCCESS_COLOR = '#16a34a';
const WARNING_COLOR = '#d97706';
const TEXT_DARK = '#111827';
const TEXT_MUTED = '#6b7280';

export class PdfExporter {
  private createDoc(): PDFKit.PDFDocument {
    return new PDFDocument({ margin: 50, size: 'A4' });
  }

  private docToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.end();
    });
  }

  private header(doc: PDFKit.PDFDocument, title: string, subtitle: string, date: Date): void {
    doc.rect(0, 0, doc.page.width, 80).fill(BRAND_COLOR);
    doc.fill('white').fontSize(20).font('Helvetica-Bold').text('ProWinTech Migration Suite', 50, 20);
    doc.fontSize(14).font('Helvetica').text(title, 50, 45);
    doc.fill(TEXT_DARK).fontSize(10).font('Helvetica').text(subtitle, 50, 95);
    doc.fontSize(9).fill(TEXT_MUTED).text(
      'Generated: ' + date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      50, 110,
    );
    doc.moveDown(2);
  }

  private section(doc: PDFKit.PDFDocument, title: string): void {
    doc.moveDown(0.5);
    doc.rect(50, doc.y, doc.page.width - 100, 20).fill('#f3f4f6');
    doc.fill(BRAND_COLOR).fontSize(11).font('Helvetica-Bold').text(title, 55, doc.y - 17);
    doc.fill(TEXT_DARK).font('Helvetica').fontSize(9);
    doc.moveDown(0.8);
  }

  private row(doc: PDFKit.PDFDocument, cols: string[], widths: number[], isHeader = false): void {
    const startX = 50;
    const startY = doc.y;
    const rowHeight = 18;

    if (isHeader) {
      doc.rect(startX, startY, widths.reduce((a, b) => a + b, 0), rowHeight).fill('#e5e7eb');
    } else if (doc.y % 36 < 18) {
      doc.rect(startX, startY, widths.reduce((a, b) => a + b, 0), rowHeight).fill('#f9fafb');
    }

    let x = startX;
    cols.forEach((col, i) => {
      doc
        .fill(isHeader ? BRAND_COLOR : TEXT_DARK)
        .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .text(col, x + 4, startY + 5, { width: widths[i] - 8, lineBreak: false });
      x += widths[i];
    });
    doc.y = startY + rowHeight;
    doc.moveDown(0.1);
  }

  private statusColor(status: string): string {
    const s = status.toLowerCase();
    if (['passed', 'completed', 'online', 'running'].includes(s)) return SUCCESS_COLOR;
    if (['failed', 'error', 'offline'].includes(s)) return DANGER_COLOR;
    if (['pending', 'paused', 'warning'].includes(s)) return WARNING_COLOR;
    return TEXT_MUTED;
  }

  async generateInfrastructureInventory(data: InfrastructureInventoryReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Infrastructure Inventory Report', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    if (data.hyperVHosts.length > 0) {
      this.section(doc, 'Hyper-V Hosts');
      this.row(doc, ['Hostname', 'Address', 'VMs', 'Memory (GB)', 'CPUs', 'OS'], [120, 100, 40, 80, 50, 110], true);
      for (const h of data.hyperVHosts) {
        this.row(doc, [
          h.hostname, h.address, `${h.runningVMs}/${h.totalVMs}`,
          String(h.memoryGb), String(h.cpuCores), h.osVersion,
        ], [120, 100, 40, 80, 50, 110]);
      }
    }

    if (data.standaloneServers.length > 0) {
      this.section(doc, 'Standalone Servers');
      this.row(doc, ['Hostname', 'IP', 'OS', 'CPU', 'Memory (GB)', 'Disk (GB)'], [120, 90, 80, 50, 80, 80], true);
      for (const s of data.standaloneServers) {
        this.row(doc, [
          s.hostname, s.ipAddress, s.osType + ' ' + s.osVersion,
          String(s.cpuCores), String(s.memoryGb), String(Math.round(s.diskGb)),
        ], [120, 90, 80, 50, 80, 80]);
      }
    }

    if (data.cloudResources.length > 0) {
      this.section(doc, 'Cloud Resources');
      this.row(doc, ['Provider', 'Type', 'Name', 'Region', 'Status'], [80, 80, 140, 100, 100], true);
      for (const r of data.cloudResources) {
        this.row(doc, [r.provider, r.resourceType, r.name, r.region, r.status], [80, 80, 140, 100, 100]);
      }
    }

    return this.docToBuffer(doc);
  }

  async generateMigrationPlan(data: MigrationPlanReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Migration Plan Report', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    this.section(doc, 'Project Overview');
    const overview = [
      ['Scenario', data.scenario],
      ['Source Environment', data.sourceEnvironment],
      ['Target Environment', data.targetEnvironment],
      ['Engineer', data.engineer],
      ['Estimated Duration', `${data.estimatedDurationDays} days`],
      ['Estimated Downtime', `${data.estimatedDowntimeMinutes} minutes`],
    ];
    for (const [label, value] of overview) {
      doc.fill(TEXT_MUTED).font('Helvetica-Bold').fontSize(8).text(label + ': ', 50, doc.y, { continued: true });
      doc.fill(TEXT_DARK).font('Helvetica').text(value);
    }

    this.section(doc, 'Migration Phases');
    this.row(doc, ['#', 'Phase Name', 'Status', 'Description'], [25, 150, 80, 245], true);
    for (const [i, phase] of data.phases.entries()) {
      this.row(doc, [
        String(i + 1), String(phase.phase), phase.status,
        (phase.notes ?? '').slice(0, 80),
      ], [25, 150, 80, 245]);
    }

    if (data.notes) {
      this.section(doc, 'Notes');
      doc.fill(TEXT_DARK).font('Helvetica').fontSize(9).text(data.notes, 50, doc.y, { width: 495 });
    }

    return this.docToBuffer(doc);
  }

  async generateValidationResults(data: ValidationResultsReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Validation Results Report', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    this.section(doc, 'Summary');
    const summaryItems = [
      ['Total Checks', data.totalChecks, TEXT_DARK],
      ['Passed', data.passedChecks, SUCCESS_COLOR],
      ['Failed', data.failedChecks, DANGER_COLOR],
      ['Pending', data.pendingChecks, WARNING_COLOR],
    ] as const;

    const pct = data.totalChecks > 0 ? Math.round((data.passedChecks / data.totalChecks) * 100) : 0;
    const startX = 50;
    const barWidth = 400;
    doc.rect(startX, doc.y + 5, barWidth, 12).fill('#e5e7eb');
    doc.rect(startX, doc.y + 5, Math.round((barWidth * pct) / 100), 12).fill(SUCCESS_COLOR);
    doc.fill(TEXT_DARK).fontSize(8).text(`${pct}% passed`, startX + barWidth + 8, doc.y + 5);
    doc.moveDown(1.5);

    for (const [label, value, color] of summaryItems) {
      doc.fill(TEXT_MUTED).font('Helvetica-Bold').fontSize(8).text(label + ': ', 50, doc.y, { continued: true });
      doc.fill(color).font('Helvetica').text(String(value));
    }

    this.section(doc, 'Validation Checks');
    this.row(doc, ['Check Name', 'Category', 'Status', 'Message'], [160, 100, 70, 170], true);
    for (const check of data.checks) {
      doc.fill(this.statusColor(check.status));
      this.row(doc, [
        check.name, check.category, check.status,
        (check.message ?? check.result ?? '').slice(0, 60),
      ], [160, 100, 70, 170]);
    }

    return this.docToBuffer(doc);
  }

  async generateRiskReport(data: RiskReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Risk Assessment Report', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    this.section(doc, 'Overall Risk Assessment');
    const riskColor =
      data.overallRiskLevel === 'critical' ? DANGER_COLOR :
      data.overallRiskLevel === 'high' ? WARNING_COLOR :
      data.overallRiskLevel === 'medium' ? '#d97706' : SUCCESS_COLOR;

    doc.fill(riskColor).font('Helvetica-Bold').fontSize(24)
       .text(`${data.overallRiskLevel.toUpperCase()} RISK`, 50, doc.y);
    doc.fill(TEXT_MUTED).font('Helvetica').fontSize(10)
       .text(`Overall Risk Score: ${data.overallScore}/100`, 50, doc.y + 5);
    doc.moveDown(1);

    if (data.riskFactors.length > 0) {
      this.section(doc, 'Risk Factors');
      this.row(doc, ['Factor', 'Category', 'Severity', 'Probability', 'Impact'], [150, 100, 70, 80, 100], true);
      for (const rf of data.riskFactors) {
        this.row(doc, [
          rf.title, rf.category, rf.level,
          String(rf.likelihood), String(rf.impact),
        ], [150, 100, 70, 80, 100]);
      }
    }

    if (data.aiAnalysis) {
      this.section(doc, 'AI Analysis');
      doc.fill(TEXT_DARK).font('Helvetica').fontSize(9).text(data.aiAnalysis, 50, doc.y, { width: 495 });
    }

    if (data.recommendations.length > 0) {
      this.section(doc, 'Recommendations');
      for (const rec of data.recommendations) {
        doc.fill(TEXT_DARK).font('Helvetica').fontSize(9)
           .text('• ' + rec, 55, doc.y, { width: 490 });
      }
    }

    return this.docToBuffer(doc);
  }

  async generateExecutiveSummary(data: ExecutiveSummaryReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Executive Summary', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    this.section(doc, 'Project Overview');
    const fields = [
      ['Scenario', data.scenario],
      ['Route', `${data.sourceEnvironment} → ${data.targetEnvironment}`],
      ['Progress', `${data.completedPhases} of ${data.totalPhases} phases complete`],
      ['Assets in Scope', String(data.totalAssets)],
      ['Risk Level', data.overallRiskLevel.toUpperCase()],
      ['Est. Completion', data.estimatedCompletionDate?.toDateString() ?? 'TBD'],
    ];
    for (const [label, value] of fields) {
      doc.fill(TEXT_MUTED).font('Helvetica-Bold').fontSize(9).text(label + ': ', 50, doc.y, { continued: true });
      doc.fill(TEXT_DARK).font('Helvetica').text(value);
    }

    if (data.executiveSummaryText) {
      this.section(doc, 'Summary');
      doc.fill(TEXT_DARK).font('Helvetica').fontSize(9)
         .text(data.executiveSummaryText, 50, doc.y, { width: 495 });
    }

    if (data.keyMilestones.length > 0) {
      this.section(doc, 'Key Milestones');
      this.row(doc, ['Milestone', 'Status', 'Date'], [250, 100, 150], true);
      for (const m of data.keyMilestones) {
        this.row(doc, [m.name, m.status, m.date ?? '—'], [250, 100, 150]);
      }
    }

    if (data.businessBenefits.length > 0) {
      this.section(doc, 'Business Benefits');
      for (const b of data.businessBenefits) {
        doc.fill(SUCCESS_COLOR).font('Helvetica').fontSize(9).text('✓ ' + b, 55, doc.y, { width: 490 });
      }
    }

    if (data.risks.length > 0) {
      this.section(doc, 'Key Risks');
      for (const r of data.risks) {
        doc.fill(WARNING_COLOR).font('Helvetica').fontSize(9).text('⚠ ' + r, 55, doc.y, { width: 490 });
      }
    }

    if (data.nextSteps.length > 0) {
      this.section(doc, 'Next Steps');
      for (const [i, s] of data.nextSteps.entries()) {
        doc.fill(TEXT_DARK).font('Helvetica').fontSize(9)
           .text(`${i + 1}. ${s}`, 55, doc.y, { width: 490 });
      }
    }

    return this.docToBuffer(doc);
  }

  async generateTechnicalSummary(data: TechnicalSummaryReportData): Promise<Buffer> {
    const doc = this.createDoc();
    this.header(doc, 'Technical Summary Report', `${data.clientName} — ${data.projectName}`, data.generatedAt);

    if (data.architectureOverview) {
      this.section(doc, 'Architecture Overview');
      doc.fill(TEXT_DARK).font('Helvetica').fontSize(9)
         .text(data.architectureOverview, 50, doc.y, { width: 495 });
    }

    const sections: Array<[string, string[]]> = [
      ['Network Changes', data.networkChanges],
      ['Storage Changes', data.storageChanges],
      ['Compute Changes', data.computeChanges],
      ['Security Considerations', data.securityConsiderations],
      ['Post-Migration Tasks', data.postMigrationTasks],
      ['Rollback Procedures', data.rollbackProcedures],
    ];

    for (const [title, items] of sections) {
      if (items.length > 0) {
        this.section(doc, title);
        for (const item of items) {
          doc.fill(TEXT_DARK).font('Helvetica').fontSize(9)
             .text('• ' + item, 55, doc.y, { width: 490 });
        }
      }
    }

    if (data.performanceBaselines.length > 0) {
      this.section(doc, 'Performance Baselines');
      this.row(doc, ['Metric', 'Before', 'After'], [200, 147, 153], true);
      for (const pb of data.performanceBaselines) {
        this.row(doc, [pb.metric, pb.before, pb.after], [200, 147, 153]);
      }
    }

    return this.docToBuffer(doc);
  }
}
