import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ReportEntity } from './entities/report.entity';
import { CreateReportDto } from './dto/create-report.dto';

const STUB_CONTENT: Record<string, string> = {
  'executive-summary': `# Executive Summary\n\n## Project Overview\n\nStub content — run AI generation for full report.\n\n## Key Metrics\n\n| Metric | Value |\n|--------|-------|\n| Total Assets | TBD |\n| Migration Waves | TBD |`,
};

function buildStubContent(reportType: string): string {
  return (
    STUB_CONTENT[reportType] ??
    `# ${reportType}\n\nStub report — populate with actual project data.`
  );
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @InjectRepository(ReportEntity)
    private readonly reportRepo: Repository<ReportEntity>,
  ) {}

  async create(dto: CreateReportDto): Promise<ReportEntity> {
    const content = dto.content ?? buildStubContent(dto.reportType);

    const report = this.reportRepo.create({
      projectId: dto.projectId,
      reportType: dto.reportType,
      title: dto.title,
      content,
      format: dto.format ?? 'markdown',
      metadata: dto.metadata ?? {},
    });

    const saved = await this.reportRepo.save(report);
    this.logger.log(
      `Created report id=${saved.id} type=${saved.reportType} project=${saved.projectId}`,
    );
    return saved;
  }

  async findAll(projectId: string, type?: string): Promise<ReportEntity[]> {
    const where: Record<string, unknown> = { projectId };
    if (type) {
      where['reportType'] = type;
    }

    const reports = await this.reportRepo.find({
      where,
      order: { createdAt: 'DESC' },
    });

    this.logger.log(
      `findAll project=${projectId} type=${type ?? 'all'} count=${reports.length}`,
    );
    return reports;
  }

  async findOne(id: string): Promise<ReportEntity> {
    try {
      const report = await this.reportRepo.findOneOrFail({ where: { id } });
      return report;
    } catch {
      this.logger.warn(`Report not found id=${id}`);
      throw new NotFoundException(`Report ${id} not found`);
    }
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id); // throws 404 if missing
    await this.reportRepo.delete(id);
    this.logger.log(`Deleted report id=${id}`);
  }

  async getExport(
    id: string,
  ): Promise<{ format: string; content: string; exportUrl: string | null; title: string }> {
    const report = await this.findOne(id);
    this.logger.log(`Export report id=${id} format=${report.format}`);
    return {
      format: report.format,
      content: report.content,
      exportUrl: report.exportUrl,
      title: report.title,
    };
  }
}
