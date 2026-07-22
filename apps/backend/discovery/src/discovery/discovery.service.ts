// ProWinTech Migration Suite — discovery service — business logic
import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AssetEntity } from './entities/asset.entity';
import { CreateScanDto } from './dto/create-scan.dto';

export interface ImportStatusResult {
  jobId: string;
  status: string;
  progress: number;
  imported: number;
  failed: number;
  errors: string[];
}

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);

  constructor(
    @InjectQueue('scan-jobs') private readonly queue: Queue,
    @InjectRepository(AssetEntity) private readonly assetRepo: Repository<AssetEntity>,
  ) {}

  async enqueueScan(dto: CreateScanDto): Promise<{ jobId: string }> {
    const job = await this.queue.add('scan', dto, { attempts: 3, backoff: 5000 });
    this.logger.log('Scan queued: ' + job.id + ' method=' + dto.method);
    return { jobId: String(job.id) };
  }

  async getJobStatus(jobId: string): Promise<unknown> {
    const job = await this.queue.getJob(jobId);
    if (!job) return { error: 'Job not found' };
    const state = await job.getState();
    return { jobId, state, progress: job.progress(), data: job.returnvalue };
  }

  async importFile(file: Express.Multer.File, projectId: string): Promise<{ jobId: string }> {
    const job = await this.queue.add(
      'import',
      { content: file.buffer.toString(), mimetype: file.mimetype, projectId },
      { attempts: 2 },
    );
    this.logger.log(`Import job queued: ${job.id} projectId=${projectId} mimetype=${file.mimetype}`);
    return { jobId: String(job.id) };
  }

  async getImportStatus(jobId: string): Promise<ImportStatusResult> {
    const job = await this.queue.getJob(jobId);
    if (!job) {
      return { jobId, status: 'not_found', progress: 0, imported: 0, failed: 0, errors: [] };
    }
    const state = await job.getState();
    const progress = typeof job.progress() === 'number' ? (job.progress() as number) : 0;
    const result = job.returnvalue as { imported?: number; failed?: number; errors?: string[] } | null;
    return {
      jobId,
      status: state,
      progress,
      imported: result?.imported ?? 0,
      failed: result?.failed ?? 0,
      errors: result?.errors ?? [],
    };
  }

  async getAssets(projectId: string): Promise<AssetEntity[]> {
    return this.assetRepo.find({ where: { projectId } });
  }
}
