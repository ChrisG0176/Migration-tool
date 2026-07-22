import { Processor, Process, OnQueueFailed } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from 'bull';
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
  ) {}

  @Process('execute-plan')
  async handleExecute(job: Job<ExecutePlanJobData>): Promise<void> {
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
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Hyper-V migration plan ${planId} failed: ${message}`);
      plan.status = 'failed';
      await this.planRepo.save(plan);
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

  private async stepPreValidate(plan: HyperVMigrationPlanEntity): Promise<void> {
    if (!plan.vmIds?.length) {
      throw new Error('Pre-validation failed: at least one VM must be selected');
    }
    if (!plan.sourceHostId || !plan.targetHostId) {
      throw new Error('Pre-validation failed: source and target hosts are required');
    }
    this.logger.debug(`[${plan.id}] Pre-validation passed for ${plan.vmIds.length} VM(s)`);
  }

  private async stepExecuteMigration(plan: HyperVMigrationPlanEntity): Promise<void> {
    // Production: invoke Hyper-V migration APIs / WinRM per plan.method
    this.logger.debug(`[${plan.id}] Executing ${plan.method} migration for VMs: ${plan.vmIds.join(', ')}`);
  }

  private async stepPostValidate(plan: HyperVMigrationPlanEntity): Promise<void> {
    this.logger.debug(`[${plan.id}] Post-validation on target host ${plan.targetHostId}`);
  }
}
