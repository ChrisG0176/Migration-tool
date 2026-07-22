// ProWinTech Migration Suite — export-engine — CSV exporter tests
import { CsvExporter } from '../src/csv.exporter';
import type { InfrastructureInventoryReportData, ValidationResultsReportData } from '../src/types';

describe('CsvExporter', () => {
  const exporter = new CsvExporter();

  const baseInfra: InfrastructureInventoryReportData = {
    projectName: 'Test Project',
    clientName: 'ACME Corp',
    generatedAt: new Date('2026-01-01T00:00:00Z'),
    hyperVHosts: [
      { hostname: 'hv01', address: '10.0.0.1', totalVMs: 10, runningVMs: 8, memoryGb: 128, cpuCores: 32, osVersion: 'Windows Server 2022' },
    ],
    standaloneServers: [
      { hostname: 'srv01', ipAddress: '10.0.1.1', osType: 'windows', osVersion: '2022', cpuCores: 8, memoryGb: 32, diskGb: 500 },
    ],
    cloudResources: [],
  };

  describe('hyperVHosts', () => {
    it('produces CSV with correct headers', () => {
      const csv = exporter.hyperVHosts(baseInfra);
      const lines = csv.split('\n');
      expect(lines[0]).toContain('Hostname');
      expect(lines[0]).toContain('Memory GB');
      expect(lines[0]).toContain('Running VMs');
    });

    it('produces a row per host', () => {
      const csv = exporter.hyperVHosts(baseInfra);
      const lines = csv.split('\n');
      expect(lines).toHaveLength(2); // header + 1 host
      expect(lines[1]).toContain('hv01');
      expect(lines[1]).toContain('10.0.0.1');
    });

    it('escapes values containing commas', () => {
      const infra = {
        ...baseInfra,
        hyperVHosts: [{ ...baseInfra.hyperVHosts[0], osVersion: 'Windows Server 2022, Datacenter' }],
      };
      const csv = exporter.hyperVHosts(infra);
      expect(csv).toContain('"Windows Server 2022, Datacenter"');
    });
  });

  describe('standaloneServers', () => {
    it('produces CSV with correct headers', () => {
      const csv = exporter.standaloneServers(baseInfra);
      expect(csv.split('\n')[0]).toContain('OS Type');
      expect(csv.split('\n')[0]).toContain('Disk GB');
    });

    it('rounds disk GB value', () => {
      const csv = exporter.standaloneServers(baseInfra);
      expect(csv.split('\n')[1]).toContain('500');
    });
  });

  describe('validationChecks', () => {
    const validationData: ValidationResultsReportData = {
      projectName: 'Test',
      clientName: 'ACME',
      generatedAt: new Date(),
      totalChecks: 3,
      passedChecks: 2,
      failedChecks: 1,
      pendingChecks: 0,
      checks: [
        { name: 'Connectivity', category: 'network', status: 'passed', result: 'OK', message: null, durationMs: 150 },
        { name: 'Disk space', category: 'resources', status: 'failed', result: null, message: 'Insufficient disk', durationMs: 50 },
      ],
    };

    it('produces correct row count', () => {
      const csv = exporter.validationChecks(validationData);
      const lines = csv.split('\n');
      expect(lines).toHaveLength(3); // header + 2 checks
    });

    it('includes duration in ms', () => {
      const csv = exporter.validationChecks(validationData);
      expect(csv).toContain('150');
    });
  });
});
