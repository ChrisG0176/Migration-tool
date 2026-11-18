// ProWinTech Migration Suite — discovery service — business logic
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AssetEntity } from './entities/asset.entity';
import { CreateScanDto } from './dto/create-scan.dto';

/** Bull v3 job retention (ADR-004 / M0-05): completed 24 h or last 1000, failed 7 days. `age` is in seconds. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

/** Scan job payload: never contains credentials (M0-05). */
export type ScanJobData = Pick<CreateScanDto, 'projectId' | 'method' | 'target'>;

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
    // M0-05 / ADR-004: inline secrets must never reach the Bull payload in Redis. The scan
    // processor does not use credentials yet (it always fails, see scan.processor.ts);
    // credential support arrives in M2 as a managed `credentialId`.
    if (dto.credentials !== undefined) {
      throw new BadRequestException('Inline credentials are not accepted; managed credentials (credentialId) arrive in M2');
    }
    const data: ScanJobData = { projectId: dto.projectId, method: dto.method, target: dto.target };
    const job = await this.queue.add('scan', data, { attempts: 3, backoff: 5000, ...JOB_RETENTION });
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
      { attempts: 2, ...JOB_RETENTION },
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
