import { Processor, Process, OnQueueFailed, OnQueueStalled } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
import { MetricsService } from '@pwt-ms/metrics';
import { HyperVMigrationPlanEntity } from './entities/hyperv-migration-plan.entity';

interface ExecutePlanJobData {
  planId: string;
}

@Processor('hyperv-migration')
export class HyperVMigrationProcessor {
  private readonly logger = new Logger(HyperVMigrationProcessor.name);

  constructor(
    @InjectRepository(HyperVMigrationPlanEntity)
    private readonly planRepo: Repository<HyperVMigrationPlanEntity>,
    private readonly metrics: MetricsService,
  ) {}

  @Process('execute-plan')
  async handleExecute(job: Job<ExecutePlanJobData>): Promise<void> {
    const startedAt = Date.now();
    const { planId } = job.data;
    const plan = await this.planRepo.findOne({ where: { id: planId } });
    if (!plan) throw new Error(`Hyper-V migration plan ${planId} not found`);

    try {
      await job.progress(0);
      await this.stepPreValidate(plan);
      await job.progress(25);

      await this.stepExecuteMigration(plan);
      await job.progress(75);

      await this.stepPostValidate(plan);
      await job.progress(100);

      plan.status = 'completed';
      await this.planRepo.save(plan);
      this.logger.log(`Hyper-V migration plan ${planId} completed`);
      this.metrics.observeQueueJob('hyperv-migration', 'completed', (Date.now() - startedAt) / 1000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Hyper-V migration plan ${planId} failed: ${message}`);
      plan.status = 'failed';
      await this.planRepo.save(plan);
      this.metrics.observeQueueJob('hyperv-migration', 'failed', (Date.now() - startedAt) / 1000, err instanceof Error ? err.name : 'unknown');
      throw err;
    }
  }

  @OnQueueFailed()
  async onFailed(job: Job<ExecutePlanJobData>, error: Error): Promise<void> {
    const planId = job.data?.planId;
    this.logger.error(`Hyper-V migration job ${job.id} failed: ${error.message}`);
    if (!planId) return;

    const plan = await this.planRepo.findOne({ where: { id: planId } });
    if (!plan || plan.status !== 'in-progress') return;

    plan.status = 'failed';
    await this.planRepo.save(plan);
  }

  @OnQueueStalled()
  onStalled(job: Job<ExecutePlanJobData>): void {
    this.logger.warn(`Hyper-V migration job ${job.id} (planId=${job.data?.planId}) stalled and will be retried by Bull`);
  }

  private async stepPreValidate(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!plan.vmIds?.length) {
      throw new Error('Pre-validation failed: at least one VM must be selected');
    }
    if (!plan.sourceHostId || !plan.targetHostId) {
      throw new Error('Pre-validation failed: source and target hosts are required');
    }
    this.logger.debug(`[${plan.id}] Pre-validation passed for ${plan.vmIds.length} VM(s)`);
  }

  // No Hyper-V execution backend (WinRM / Hyper-V WMI / PowerShell Direct) is
  // implemented yet. These steps previously only logged a debug line, so
  // handleExecute marked the plan "completed" without moving a single VM —
  // telling operators a migration succeeded when nothing happened. They now
  // throw, so the plan ends "failed" with an honest reason (same approach as
  // discovery's scan.processor.ts). Replace each throw with a real
  // implementation; do not reintroduce a no-op.
  private async stepExecuteMigration(plan: HyperVMigrationPlanEntity): Promise<void> {
    throw new Error(
      `Hyper-V '${plan.method}' migration execution is not implemented; no VMs were migrated (plan ${plan.id}).`,
    );
  }

  private async stepPostValidate(plan: HyperVMigrationPlanEntity): Promise<void> {
    throw new Error(
      `Hyper-V post-migration validation is not implemented; target host ${plan.targetHostId} was not checked.`,
    );
  }
}
