import { Test, TestingModule } from '@nestjs/testing';
import { DiscoveryController } from '../src/discovery/discovery.controller';
import { DiscoveryService } from '../src/discovery/discovery.service';
import { AssetEntity } from '../src/discovery/entities/asset.entity';

const mockDiscoveryService = {
  enqueueScan: jest.fn(),
  getJobStatus: jest.fn(),
  importFile: jest.fn(),
  getAssets: jest.fn(),
};

describe('DiscoveryController', () => {
  let controller: DiscoveryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DiscoveryController],
      providers: [{ provide: DiscoveryService, useValue: mockDiscoveryService }],
    }).compile();
    controller = module.get<DiscoveryController>(DiscoveryController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('returns ok status with service name', () => {
      const result = controller.health();
      expect(result).toMatchObject({ status: 'ok', service: 'discovery' });
    });
  });

  describe('startScan()', () => {
    it('delegates to svc.enqueueScan and returns jobId', async () => {
      const dto = { projectId: 'proj-1', method: 'snmp' as const, target: '10.0.0.0/24' };
      mockDiscoveryService.enqueueScan.mockResolvedValue({ jobId: 'job-1' });

      const result = await controller.startScan(dto);

      expect(mockDiscoveryService.enqueueScan).toHaveBeenCalledWith(dto);
      expect(result).toEqual({ jobId: 'job-1' });
    });
  });

  describe('getJob()', () => {
    it('returns job status from service', async () => {
      const status = { jobId: 'job-1', state: 'active', progress: 50, data: null };
      mockDiscoveryService.getJobStatus.mockResolvedValue(status);

      const result = await controller.getJob('job-1');

      expect(mockDiscoveryService.getJobStatus).toHaveBeenCalledWith('job-1');
      expect(result).toEqual(status);
    });

    it('returns error object when job is not found', async () => {
      mockDiscoveryService.getJobStatus.mockResolvedValue({ error: 'Job not found' });
      const result = await controller.getJob('missing') as { error: string };
      expect(result.error).toBe('Job not found');
    });
  });

  describe('importFile()', () => {
    it('delegates file and projectId to svc.importFile', async () => {
      const file = { buffer: Buffer.from('data'), mimetype: 'text/csv' } as Express.Multer.File;
      mockDiscoveryService.importFile.mockResolvedValue({ imported: 0 });

      const result = await controller.importFile(file, 'proj-1');

      expect(mockDiscoveryService.importFile).toHaveBeenCalledWith(file, 'proj-1');
      expect(result).toEqual({ imported: 0 });
    });
  });

  describe('getAssets()', () => {
    it('returns assets for the given projectId', async () => {
      const assets = [{ id: 'a1', projectId: 'proj-1' }] as AssetEntity[];
      mockDiscoveryService.getAssets.mockResolvedValue(assets);

      const result = await controller.getAssets('proj-1');

      expect(mockDiscoveryService.getAssets).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(assets);
    });

    it('returns empty array when no assets exist', async () => {
      mockDiscoveryService.getAssets.mockResolvedValue([]);
      expect(await controller.getAssets('proj-empty')).toEqual([]);
    });
  });
});
