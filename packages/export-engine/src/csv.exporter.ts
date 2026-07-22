// ProWinTech Migration Suite — @pwt-ms/export-engine — CSV data exporter
import type { InfrastructureInventoryReportData, ValidationResultsReportData } from './types';

function escape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function rows(headers: string[], data: unknown[][]): string {
  const lines = [headers.map(escape).join(',')];
  for (const row of data) {
    lines.push(row.map(escape).join(','));
  }
  return lines.join('\n');
}

export class CsvExporter {
  hyperVHosts(data: InfrastructureInventoryReportData): string {
    return rows(
      ['Hostname', 'Address', 'Total VMs', 'Running VMs', 'Memory GB', 'CPU Cores', 'OS Version'],
      data.hyperVHosts.map((h) => [h.hostname, h.address, h.totalVMs, h.runningVMs, h.memoryGb, h.cpuCores, h.osVersion]),
    );
  }

  standaloneServers(data: InfrastructureInventoryReportData): string {
    return rows(
      ['Hostname', 'IP Address', 'OS Type', 'OS Version', 'CPU Cores', 'Memory GB', 'Disk GB'],
      data.standaloneServers.map((s) => [s.hostname, s.ipAddress, s.osType, s.osVersion, s.cpuCores, s.memoryGb, Math.round(s.diskGb)]),
    );
  }

  cloudResources(data: InfrastructureInventoryReportData): string {
    return rows(
      ['Provider', 'Resource Type', 'Name', 'Region', 'Status'],
      data.cloudResources.map((r) => [r.provider, r.resourceType, r.name, r.region, r.status]),
    );
  }

  validationChecks(data: ValidationResultsReportData): string {
    return rows(
      ['Check Name', 'Category', 'Status', 'Result', 'Message', 'Duration (ms)'],
      data.checks.map((c) => [c.name, c.category, c.status, c.result ?? '', c.message ?? '', c.durationMs ?? '']),
    );
  }
}
