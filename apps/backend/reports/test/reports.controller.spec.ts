import { Test, TestingModule } from '@nestjs/testing';
import { ReportsController } from '../src/reports/reports.controller';
import { ReportsService } from '../src/reports/reports.service';
import { ReportEntity } from '../src/reports/entities/report.entity';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  remove: jest.fn(),
  getExport: jest.fn(),
};

const makeReport = (overrides: Partial<ReportEntity> = {}): ReportEntity =>
  ({
    id: 'report-1',
    projectId: 'proj-1',
    type: 'executive-summary',
    format: 'markdown',
    title: 'Executive Summary',
    content: '# Summary\nContent here.',
    exportUrl: null,
    createdAt: new Date('2026-01-01'),
    ...overrides,
  } as unknown as ReportEntity);

describe('ReportsController', () => {
  let controller: ReportsController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [{ provide: ReportsService, useValue: mockService }],
    }).compile();
    controller = module.get<ReportsController>(ReportsController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return status ok for reports service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('reports');
    });
  });

  describe('create()', () => {
    it('should delegate to reportsService.create and return the result', async () => {
      const dto = { projectId: 'proj-1', reportType: 'executive-summary' as const, title: 'Summary' };
      const report = makeReport();
      mockService.create.mockResolvedValue(report);
      const result = await controller.create(dto);
      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('report-1');
    });
  });

  describe('findAll()', () => {
    it('should return all reports for a project', async () => {
      const reports = [makeReport(), makeReport({ id: 'report-2' })];
      mockService.findAll.mockResolvedValue(reports);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1', undefined);
      expect(result).toHaveLength(2);
    });

    it('should pass type filter when provided', async () => {
      mockService.findAll.mockResolvedValue([makeReport()]);
      await controller.findAll('proj-1', 'risk-assessment');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1', 'risk-assessment');
    });
  });

  describe('findOne()', () => {
    it('should return a report by ID', async () => {
      const report = makeReport();
      mockService.findOne.mockResolvedValue(report);
      const result = await controller.findOne('report-1');
      expect(mockService.findOne).toHaveBeenCalledWith('report-1');
      expect(result.id).toBe('report-1');
    });
  });

  describe('remove()', () => {
    it('should call remove on the service', async () => {
      mockService.remove.mockResolvedValue(undefined);
      await controller.remove('report-1');
      expect(mockService.remove).toHaveBeenCalledWith('report-1');
    });
  });

  describe('getExport()', () => {
    it('should return export data for a report', async () => {
      const exportData = { format: 'markdown', content: '# Report', exportUrl: null, title: 'Executive Summary' };
      mockService.getExport.mockResolvedValue(exportData);
      const result = await controller.getExport('report-1');
      expect(mockService.getExport).toHaveBeenCalledWith('report-1');
      expect(result.format).toBe('markdown');
    });
  });
});
