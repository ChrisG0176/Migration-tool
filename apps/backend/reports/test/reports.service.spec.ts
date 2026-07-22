import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ReportsService } from '../src/reports/reports.service';
import { ReportEntity } from '../src/reports/entities/report.entity';
import { CreateReportDto } from '../src/reports/dto/create-report.dto';

const mockReport = (): ReportEntity => ({
  id: 'uuid-1',
  projectId: 'project-123',
  reportType: 'executive-summary',
  title: 'Test Report',
  content: '# Executive Summary\n\n...',
  exportUrl: null,
  format: 'markdown',
  metadata: {},
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});

type MockRepo = Partial<Record<keyof Repository<ReportEntity>, jest.Mock>>;

const createMockRepo = (): MockRepo => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOneOrFail: jest.fn(),
  delete: jest.fn(),
});

describe('ReportsService', () => {
  let service: ReportsService;
  let repo: MockRepo;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: getRepositoryToken(ReportEntity),
          useValue: createMockRepo(),
        },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
    repo = module.get<MockRepo>(getRepositoryToken(ReportEntity));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create()', () => {
    it('saves a report with provided content', async () => {
      const dto: CreateReportDto = {
        projectId: 'project-123',
        reportType: 'executive-summary',
        title: 'My Report',
        content: '# Custom content',
        format: 'markdown',
      };
      const entity = { ...mockReport(), content: dto.content };
      repo.create!.mockReturnValue(entity);
      repo.save!.mockResolvedValue(entity);

      const result = await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ content: '# Custom content' }),
      );
      expect(repo.save).toHaveBeenCalledWith(entity);
      expect(result.content).toBe('# Custom content');
    });

    it('generates stub content when content is omitted', async () => {
      const dto: CreateReportDto = {
        projectId: 'project-123',
        reportType: 'executive-summary',
        title: 'Auto Report',
      };
      const entity = mockReport();
      repo.create!.mockReturnValue(entity);
      repo.save!.mockResolvedValue(entity);

      await service.create(dto);

      const createArg = repo.create!.mock.calls[0][0] as Partial<ReportEntity>;
      expect(createArg.content).toContain('Executive Summary');
    });

    it('uses generic stub for unknown types', async () => {
      const dto: CreateReportDto = {
        projectId: 'project-123',
        reportType: 'wave-report',
        title: 'Wave Report',
      };
      const entity = { ...mockReport(), reportType: 'wave-report' };
      repo.create!.mockReturnValue(entity);
      repo.save!.mockResolvedValue(entity);

      await service.create(dto);

      const createArg = repo.create!.mock.calls[0][0] as Partial<ReportEntity>;
      expect(createArg.content).toContain('wave-report');
    });

    it('defaults format to markdown when omitted', async () => {
      const dto: CreateReportDto = {
        projectId: 'project-123',
        reportType: 'handoff',
        title: 'Handoff',
      };
      const entity = mockReport();
      repo.create!.mockReturnValue(entity);
      repo.save!.mockResolvedValue(entity);

      await service.create(dto);

      const createArg = repo.create!.mock.calls[0][0] as Partial<ReportEntity>;
      expect(createArg.format).toBe('markdown');
    });
  });

  describe('findAll()', () => {
    it('returns reports for a project', async () => {
      const reports = [mockReport()];
      repo.find!.mockResolvedValue(reports);

      const result = await service.findAll('project-123');

      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { projectId: 'project-123' } }),
      );
      expect(result).toEqual(reports);
    });

    it('filters by type when provided', async () => {
      repo.find!.mockResolvedValue([]);

      await service.findAll('project-123', 'risk-assessment');

      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: 'project-123', reportType: 'risk-assessment' },
        }),
      );
    });
  });

  describe('findOne()', () => {
    it('returns a report by id', async () => {
      const entity = mockReport();
      repo.findOneOrFail!.mockResolvedValue(entity);

      const result = await service.findOne('uuid-1');
      expect(result).toEqual(entity);
    });

    it('throws NotFoundException when not found', async () => {
      repo.findOneOrFail!.mockRejectedValue(new Error('Entity not found'));

      await expect(service.findOne('bad-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove()', () => {
    it('deletes a report by id', async () => {
      const entity = mockReport();
      repo.findOneOrFail!.mockResolvedValue(entity);
      repo.delete!.mockResolvedValue({ affected: 1 });

      await service.remove('uuid-1');

      expect(repo.delete).toHaveBeenCalledWith('uuid-1');
    });

    it('throws NotFoundException when report does not exist', async () => {
      repo.findOneOrFail!.mockRejectedValue(new Error('not found'));

      await expect(service.remove('ghost-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getExport()', () => {
    it('returns export data', async () => {
      const entity = { ...mockReport(), exportUrl: 'https://cdn.example.com/r/uuid-1.md' };
      repo.findOneOrFail!.mockResolvedValue(entity);

      const result = await service.getExport('uuid-1');

      expect(result).toEqual({
        format: entity.format,
        content: entity.content,
        exportUrl: entity.exportUrl,
        title: entity.title,
      });
    });
  });
});
