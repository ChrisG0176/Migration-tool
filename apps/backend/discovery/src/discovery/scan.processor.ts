// ProWinTech Migration Suite — discovery service — BullMQ scan job processor
import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { AssetEntity } from './entities/asset.entity';
import type { CreateScanDto } from './dto/create-scan.dto';

export interface ImportResult {
  imported: number;
  failed: number;
  errors: string[];
}

@Processor('scan-jobs')
export class ScanProcessor {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    @InjectRepository(AssetEntity) private readonly assetRepo: Repository<AssetEntity>,
    private readonly metrics: MetricsService,
  ) {}

  @Process('scan')
  async handleScan(job: Job<CreateScanDto>): Promise<void> {
    this.logger.log('Processing scan job ' + job.id + ' method=' + job.data.method);
    // No discovery adapter (snmp/wmi/ssh/ldap/vcenter) is implemented yet in
    // this repository. This handler previously reported 100% progress and
    // let Bull mark the job "completed" without ever performing a scan —
    // silently lying to any caller polling job status into believing a real
    // network scan ran and simply found no assets. Throwing here makes Bull
    // mark the job "failed" with an honest reason, applies the queue's
    // existing attempts/backoff retry policy, and is recorded by the
    // existing OnQueueFailed metrics listener below.
    throw new Error(
      `Discovery method '${job.data.method}' has no scan adapter implemented; no network scan was performed.`,
    );
  }

  @Process('import')
  async handleImport(job: Job<{ content: string; mimetype: string; projectId: string }>): Promise<ImportResult> {
    const startedAt = Date.now();
    this.logger.log('Processing import job ' + job.id + ' projectId=' + job.data.projectId);
    const { content, mimetype, projectId } = job.data;

    await job.progress(10);

    let rows: Partial<AssetEntity>[];
    try {
      rows = this.parseContent(content, mimetype, projectId);
    } catch (err: unknown) {
      await job.progress(100);
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn('Import job ' + job.id + ' parse failed: ' + message);
      this.metrics.observeQueueJob('scan-jobs', 'failed', (Date.now() - startedAt) / 1000, 'parse_error');
      return { imported: 0, failed: 0, errors: [message] };
    }

    await job.progress(50);

    let imported = 0;
    const errors: string[] = [];

    for (const row of rows) {
      try {
        await this.assetRepo.save(this.assetRepo.create(row));
        imported++;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${row.hostname ?? 'unknown'}: ${message}`);
      }
    }

    await job.progress(100);
    const result: ImportResult = { imported, failed: errors.length, errors };
    this.logger.log(`Import job ${job.id} complete: imported=${imported} failed=${errors.length}`);
    this.metrics.observeQueueJob(
      'scan-jobs',
      errors.length > 0 && imported === 0 ? 'failed' : 'completed',
      (Date.now() - startedAt) / 1000,
      errors.length > 0 ? 'row_errors' : undefined,
    );
    return result;
  }

  @OnQueueFailed()
  onFailed(job: Job, error: Error): void {
    this.logger.error(`Scan queue job ${job.id} (name=${job.name}) failed: ${error.message}`);
    this.metrics.observeQueueJob('scan-jobs', 'failed', 0, error.name || 'unknown');
  }

  @OnQueueStalled()
  onStalled(job: Job): void {
    this.logger.warn(`Scan queue job ${job.id} (name=${job.name}) stalled and will be retried by Bull`);
  }

  private parseContent(content: string, mimetype: string, projectId: string): Partial<AssetEntity>[] {
    if (mimetype === 'application/json' || mimetype === 'text/json') {
      return this.parseJson(content, projectId);
    }
    if (mimetype === 'text/csv' || mimetype === 'application/csv' || mimetype === 'text/plain') {
      return this.parseCsv(content, projectId);
    }
    throw new Error(`Unsupported file type: ${mimetype}. Supported: application/json, text/csv`);
  }

  private parseJson(content: string, projectId: string): Partial<AssetEntity>[] {
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed)) throw new Error('JSON import must be an array of asset objects');
    return parsed.map((item: unknown, i: number) => {
      const obj = item as Record<string, unknown>;
      if (!obj['hostname'] || !obj['ipAddress']) {
        throw new Error(`Row ${i + 1}: hostname and ipAddress are required`);
      }
      return {
        projectId,
        hostname: String(obj['hostname']),
        ipAddress: String(obj['ipAddress']),
        macAddress: obj['macAddress'] ? String(obj['macAddress']) : undefined,
        assetType: (obj['assetType'] as AssetEntity['assetType']) ?? 'server',
        discoverySource: 'file-import' as AssetEntity['discoverySource'],
        metadata: (obj['metadata'] as AssetEntity['metadata']) ?? {},
        tags: Array.isArray(obj['tags']) ? (obj['tags'] as string[]) : [],
      };
    });
  }

  private parseCsv(content: string, projectId: string): Partial<AssetEntity>[] {
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) throw new Error('CSV must have a header row and at least one data row');

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    const hostnameIdx = headers.indexOf('hostname');
    const ipIdx = headers.indexOf('ipaddress');

    if (hostnameIdx === -1 || ipIdx === -1) {
      throw new Error('CSV must include hostname and ipAddress columns');
    }

    const macIdx = headers.indexOf('macaddress');
    const typeIdx = headers.indexOf('assettype');

    return lines.slice(1).map((line, i) => {
      const cols = line.split(',').map(c => c.trim());
      const hostname = cols[hostnameIdx];
      const ipAddress = cols[ipIdx];
      if (!hostname || !ipAddress) {
        throw new Error(`Row ${i + 2}: hostname and ipAddress are required`);
      }
      return {
        projectId,
        hostname,
        ipAddress,
        macAddress: macIdx !== -1 && cols[macIdx] ? cols[macIdx] : undefined,
        assetType: (typeIdx !== -1 && cols[typeIdx] ? cols[typeIdx] : 'server') as AssetEntity['assetType'],
        discoverySource: 'file-import' as AssetEntity['discoverySource'],
        metadata: {},
        tags: [],
      };
    });
  }
}
