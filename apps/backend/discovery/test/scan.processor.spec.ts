// ProWinTech Migration Suite — discovery service — scan/import processor unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MetricsService } from '@pwt-ms/metrics';
import { ScanProcessor, ImportResult } from '../src/discovery/scan.processor';
import { AssetEntity } from '../src/discovery/entities/asset.entity';

const makeRepo = () => ({
  create: jest.fn((data: Partial<AssetEntity>) => data as AssetEntity),
  save: jest.fn().mockResolvedValue({}),
});

const makeMetrics = () => ({
  observeQueueJob: jest.fn(),
});

const makeJob = (id: string, data: unknown) => ({
  id,
  data,
  name: 'scan',
  progress: jest.fn().mockResolvedValue(undefined),
});

const JSON_VALID = JSON.stringify([
  { hostname: 'srv-01', ipAddress: '10.0.0.1', macAddress: '00:11:22:33:44:55', assetType: 'server' },
  { hostname: 'srv-02', ipAddress: '10.0.0.2' },
]);

const CSV_VALID = [
  'hostname,ipAddress,macAddress,assetType',
  'srv-01,10.0.0.1,00:11:22:33:44:55,server',
  'srv-02,10.0.0.2,,workstation',
].join('\n');

describe('ScanProcessor', () => {
  let processor: ScanProcessor;
  let repo: ReturnType<typeof makeRepo>;
  let metrics: ReturnType<typeof makeMetrics>;

  beforeEach(async () => {
    repo = makeRepo();
    metrics = makeMetrics();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScanProcessor,
        { provide: getRepositoryToken(AssetEntity), useValue: repo },
        { provide: MetricsService, useValue: metrics },
      ],
    }).compile();
    processor = module.get<ScanProcessor>(ScanProcessor);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(processor).toBeDefined());

  describe('onFailed()', () => {
    it('logs and records a queue_job_failures metric', () => {
      const job = makeJob('job-x', {});
      processor.onFailed(job as any, new Error('boom'));
      expect(metrics.observeQueueJob).toHaveBeenCalledWith('scan-jobs', 'failed', 0, 'Error');
    });
  });

  describe('onStalled()', () => {
    it('logs without throwing', () => {
      const job = makeJob('job-y', {});
      expect(() => processor.onStalled(job as any)).not.toThrow();
    });
  });

  // ─── handleScan ─────────────────────────────────────────────────────────────

  describe('handleScan()', () => {
    it('throws instead of silently reporting success, since no discovery adapter is implemented', async () => {
      const job = makeJob('job-scan', { method: 'winrm', projectId: 'proj-1', target: '10.0.0.0/24' });
      await expect(processor.handleScan(job as any)).rejects.toThrow(/no scan adapter implemented/i);
      expect(job.progress).not.toHaveBeenCalled();
    });

    it('includes the requested discovery method in the error message', async () => {
      const job = makeJob('job-scan-2', { method: 'snmp', projectId: 'proj-1', target: '10.0.0.0/24' });
      await expect(processor.handleScan(job as any)).rejects.toThrow(/snmp/);
    });
  });

  // ─── handleImport — JSON ─────────────────────────────────────────────────────

  describe('handleImport() — JSON', () => {
    it('imports two valid JSON rows and returns ImportResult', async () => {
      repo.save.mockResolvedValue({});
      const job = makeJob('job-1', { content: JSON_VALID, mimetype: 'application/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(2);
      expect(result.failed).toBe(0);
      expect(result.errors).toHaveLength(0);
    });

    it('sets discoverySource to file-import for all JSON rows', async () => {
      const job = makeJob('job-2', { content: JSON_VALID, mimetype: 'application/json', projectId: 'proj-1' });
      await processor.handleImport(job as any);
      expect(repo.create).toHaveBeenCalledTimes(2);
      const firstCall = repo.create.mock.calls[0][0] as Partial<AssetEntity>;
      expect(firstCall.discoverySource).toBe('file-import');
    });

    it('assigns projectId from job data to each JSON row', async () => {
      const job = makeJob('job-3', { content: JSON_VALID, mimetype: 'application/json', projectId: 'proj-XYZ' });
      await processor.handleImport(job as any);
      const firstCall = repo.create.mock.calls[0][0] as Partial<AssetEntity>;
      expect(firstCall.projectId).toBe('proj-XYZ');
    });

    it('returns parse error when JSON is not an array', async () => {
      const job = makeJob('job-4', { content: '{"hostname":"x"}', mimetype: 'application/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(0);
      expect(result.errors[0]).toMatch(/array/i);
      expect(job.progress).toHaveBeenCalledWith(100);
    });

    it('returns parse error when JSON is invalid', async () => {
      const job = makeJob('job-5', { content: 'not-json{', mimetype: 'application/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(0);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('returns parse error when a row is missing hostname or ipAddress', async () => {
      const bad = JSON.stringify([{ ipAddress: '1.2.3.4' }]);
      const job = makeJob('job-6', { content: bad, mimetype: 'application/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(0);
      expect(result.errors[0]).toMatch(/hostname/i);
    });

    it('tracks per-row DB save errors without aborting remaining rows', async () => {
      repo.save
        .mockRejectedValueOnce(new Error('constraint violation'))
        .mockResolvedValue({});
      const job = makeJob('job-7', { content: JSON_VALID, mimetype: 'application/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors[0]).toMatch(/constraint violation/);
    });

    it('emits progress at 10%, 50%, and 100%', async () => {
      const job = makeJob('job-8', { content: JSON_VALID, mimetype: 'application/json', projectId: 'proj-1' });
      await processor.handleImport(job as any);
      expect(job.progress).toHaveBeenNthCalledWith(1, 10);
      expect(job.progress).toHaveBeenNthCalledWith(2, 50);
      expect(job.progress).toHaveBeenNthCalledWith(3, 100);
    });

    it('supports text/json mimetype alias', async () => {
      const job = makeJob('job-9', { content: JSON_VALID, mimetype: 'text/json', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(2);
    });
  });

  // ─── handleImport — CSV ──────────────────────────────────────────────────────

  describe('handleImport() — CSV', () => {
    it('imports two valid CSV rows and returns ImportResult', async () => {
      const job = makeJob('job-csv-1', { content: CSV_VALID, mimetype: 'text/csv', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(2);
      expect(result.failed).toBe(0);
    });

    it('sets discoverySource to file-import for all CSV rows', async () => {
      const job = makeJob('job-csv-2', { content: CSV_VALID, mimetype: 'text/csv', projectId: 'proj-1' });
      await processor.handleImport(job as any);
      const first = repo.create.mock.calls[0][0] as Partial<AssetEntity>;
      expect(first.discoverySource).toBe('file-import');
    });

    it('defaults assetType to server when column is absent', async () => {
      const csv = 'hostname,ipAddress\nsrv-01,10.0.0.1';
      const job = makeJob('job-csv-3', { content: csv, mimetype: 'text/csv', projectId: 'proj-1' });
      await processor.handleImport(job as any);
      const call = repo.create.mock.calls[0][0] as Partial<AssetEntity>;
      expect(call.assetType).toBe('server');
    });

    it('returns parse error when CSV has no header row', async () => {
      const job = makeJob('job-csv-4', { content: 'singleline', mimetype: 'text/csv', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.errors[0]).toMatch(/header/i);
    });

    it('returns parse error when hostname or ipAddress column is missing', async () => {
      const csv = 'mac,assetType\n00:11:22:33:44:55,server';
      const job = makeJob('job-csv-5', { content: csv, mimetype: 'text/csv', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.errors[0]).toMatch(/hostname/i);
    });

    it('supports application/csv mimetype alias', async () => {
      const job = makeJob('job-csv-6', { content: CSV_VALID, mimetype: 'application/csv', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(2);
    });

    it('tracks per-row DB errors for CSV rows', async () => {
      repo.save.mockRejectedValueOnce(new Error('db failure')).mockResolvedValue({});
      const job = makeJob('job-csv-7', { content: CSV_VALID, mimetype: 'text/csv', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors[0]).toMatch(/srv-01/);
    });
  });

  // ─── handleImport — unsupported mimetype ─────────────────────────────────────

  describe('handleImport() — unsupported mimetype', () => {
    it('returns an error and imported=0 for unsupported mimetype', async () => {
      const job = makeJob('job-bad-mime', { content: '<xml/>', mimetype: 'text/xml', projectId: 'proj-1' });
      const result = await processor.handleImport(job as any) as ImportResult;
      expect(result.imported).toBe(0);
      expect(result.errors[0]).toMatch(/unsupported/i);
      expect(job.progress).toHaveBeenCalledWith(100);
    });

    it('does not call repo.save for unsupported mimetype', async () => {
      const job = makeJob('job-bad-mime-2', { content: 'data', mimetype: 'application/octet-stream', projectId: 'proj-1' });
      await processor.handleImport(job as any);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });
});
