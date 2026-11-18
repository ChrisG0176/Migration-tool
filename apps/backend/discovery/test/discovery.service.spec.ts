// ProWinTech Migration Suite — discovery service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DiscoveryService } from '../src/discovery/discovery.service';
import { AssetEntity } from '../src/discovery/entities/asset.entity';

const makeMockJob = (id = 'job-1', overrides: Partial<{ returnvalue: unknown; failedReason: string | null }> = {}) => ({
  id,
  getState: jest.fn().mockResolvedValue('waiting'),
  progress: jest.fn().mockReturnValue(0),
  returnvalue: null,
  failedReason: null,
  ...overrides,
});

const makeQueue = () => ({
  add: jest.fn(),
  getJob: jest.fn(),
});

const makeRepo = () => ({
  find: jest.fn(),
});

describe('DiscoveryService', () => {
  let service: DiscoveryService;
  let queue: ReturnType<typeof makeQueue>;
  let repo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    queue = makeQueue();
    repo = makeRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DiscoveryService,
        { provide: 'BullQueue_scan-jobs', useValue: queue },
        { provide: getRepositoryToken(AssetEntity), useValue: repo },
      ],
    }).compile();
    service = module.get<DiscoveryService>(DiscoveryService);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('enqueueScan()', () => {
    it('should add a scan job to the queue and return its id', async () => {
      const mockJob = { id: 'job-123' };
      queue.add.mockResolvedValue(mockJob);
      const dto = { projectId: 'proj-1', method: 'snmp' as const, target: '192.168.1.0/24' };
      const result = await service.enqueueScan(dto);
      expect(queue.add).toHaveBeenCalledWith('scan', dto, { attempts: 3, backoff: 5000, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
      expect(result.jobId).toBe('job-123');
    });

    it('M0-05: rejects inline credentials and never puts them in the job payload', async () => {
      const dto = { projectId: 'proj-1', method: 'snmp' as const, target: '192.168.1.0/24', credentials: { password: 'hunter2' } };
      await expect(service.enqueueScan(dto)).rejects.toThrow('Inline credentials are not accepted');
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('M0-05: the scan job payload has only projectId/method/target', async () => {
      queue.add.mockResolvedValue({ id: 'j' });
      await service.enqueueScan({ projectId: 'p', method: 'snmp' as const, target: '10.0.0.1', extra: 'x' } as any);
      expect(Object.keys(queue.add.mock.calls[0][1]).sort()).toEqual(['method', 'projectId', 'target']);
    });
  });

  describe('getJobStatus()', () => {
    it('should return job status when job exists', async () => {
      const mockJob = makeMockJob('job-1');
      queue.getJob.mockResolvedValue(mockJob);
      const result = await service.getJobStatus('job-1') as any;
      expect(result.jobId).toBe('job-1');
      expect(result.state).toBe('waiting');
    });

    it('should return error object when job is not found', async () => {
      queue.getJob.mockResolvedValue(null);
      const result = await service.getJobStatus('missing') as any;
      expect(result.error).toBe('Job not found');
    });
  });

  describe('importFile()', () => {
    it('should add an import job and return { jobId }', async () => {
      const mockJob = { id: 'job-import-1' };
      queue.add.mockResolvedValue(mockJob);
      const file = { buffer: Buffer.from('csv,data'), mimetype: 'text/csv' } as Express.Multer.File;
      const result = await service.importFile(file, 'proj-1');
      expect(queue.add).toHaveBeenCalledWith('import', expect.objectContaining({ mimetype: 'text/csv', projectId: 'proj-1' }), { attempts: 2, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
      expect(result).toEqual({ jobId: 'job-import-1' });
    });

    it('passes file content as string to the queue job', async () => {
      queue.add.mockResolvedValue({ id: 'job-2' });
      const file = { buffer: Buffer.from('hello'), mimetype: 'application/json' } as Express.Multer.File;
      await service.importFile(file, 'proj-2');
      const jobData = queue.add.mock.calls[0][1] as { content: string };
      expect(jobData.content).toBe('hello');
    });
  });

  describe('getImportStatus()', () => {
    it('returns status, progress, and result counts when job exists', async () => {
      const mockJob = makeMockJob('job-1', {
        returnvalue: { imported: 5, failed: 1, errors: ['row 3: missing ipAddress'] },
      });
      mockJob.getState.mockResolvedValue('completed');
      mockJob.progress.mockReturnValue(100);
      queue.getJob.mockResolvedValue(mockJob);

      const result = await service.getImportStatus('job-1');

      expect(result).toEqual({
        jobId: 'job-1',
        status: 'completed',
        progress: 100,
        imported: 5,
        failed: 1,
        errors: ['row 3: missing ipAddress'],
      });
    });

    it('returns not_found status when job does not exist', async () => {
      queue.getJob.mockResolvedValue(null);
      const result = await service.getImportStatus('missing');
      expect(result).toEqual({ jobId: 'missing', status: 'not_found', progress: 0, imported: 0, failed: 0, errors: [] });
    });

    it('returns zero counts when job is still active and has no returnvalue', async () => {
      const mockJob = makeMockJob('job-active');
      mockJob.getState.mockResolvedValue('active');
      mockJob.progress.mockReturnValue(50);
      queue.getJob.mockResolvedValue(mockJob);

      const result = await service.getImportStatus('job-active');
      expect(result.status).toBe('active');
      expect(result.progress).toBe(50);
      expect(result.imported).toBe(0);
      expect(result.errors).toEqual([]);
    });

    it('returns 0 progress when job.progress() is not a number', async () => {
      const mockJob = makeMockJob('job-nan');
      mockJob.progress.mockReturnValue(undefined);
      mockJob.getState.mockResolvedValue('waiting');
      queue.getJob.mockResolvedValue(mockJob);

      const result = await service.getImportStatus('job-nan');
      expect(result.progress).toBe(0);
    });
  });

  describe('getAssets()', () => {
    it('should return assets for a project', async () => {
      const assets = [{ id: 'asset-1', projectId: 'proj-1' }, { id: 'asset-2', projectId: 'proj-1' }] as AssetEntity[];
      repo.find.mockResolvedValue(assets);
      const result = await service.getAssets('proj-1');
      expect(repo.find).toHaveBeenCalledWith({ where: { projectId: 'proj-1' } });
      expect(result).toHaveLength(2);
    });

    it('should return empty array when no assets exist', async () => {
      repo.find.mockResolvedValue([]);
      const result = await service.getAssets('proj-empty');
      expect(result).toEqual([]);
    });
  });
});
