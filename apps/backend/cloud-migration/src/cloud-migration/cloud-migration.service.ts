import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CloudMigrationEntity } from './entities/cloud-migration.entity';
import { CreateCloudMigrationDto } from './dto/create-cloud-migration.dto';
import { UpdateCloudMigrationStatusDto } from './dto/update-cloud-migration-status.dto';

@Injectable()
export class CloudMigrationService {
  private readonly logger = new Logger(CloudMigrationService.name);

  constructor(
    @InjectRepository(CloudMigrationEntity)
    private readonly cloudMigrationRepository: Repository<CloudMigrationEntity>,
  ) {}

  async create(
    createDto: CreateCloudMigrationDto,
  ): Promise<CloudMigrationEntity> {
    this.logger.log(
      `Creating migration plan for project ${createDto.projectId}`,
    );
    const plan = this.cloudMigrationRepository.create(createDto);
    const saved = await this.cloudMigrationRepository.save(plan);
    this.logger.log(`Migration plan created with id ${saved.id}`);
    return saved;
  }

  async findAll(projectId: string): Promise<CloudMigrationEntity[]> {
    this.logger.log(`Fetching all migration plans for project ${projectId}`);
    return this.cloudMigrationRepository.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(planId: string): Promise<CloudMigrationEntity> {
    this.logger.log(`Fetching migration plan ${planId}`);
    const plan = await this.cloudMigrationRepository.findOne({
      where: { id: planId },
    });
    if (!plan) {
      throw new NotFoundException(`Migration plan ${planId} not found`);
    }
    return plan;
  }

  async updateStatus(
    planId: string,
    updateStatusDto: UpdateCloudMigrationStatusDto,
  ): Promise<CloudMigrationEntity> {
    this.logger.log(
      `Updating status of migration plan ${planId} to ${updateStatusDto.status}`,
    );
    const plan = await this.findOne(planId);

    plan.status = updateStatusDto.status;

    if (updateStatusDto.status === 'in-progress' && !plan.startedAt) {
      plan.startedAt = new Date();
    }

    if (
      (updateStatusDto.status === 'complete' ||
        updateStatusDto.status === 'failed') &&
      !plan.completedAt
    ) {
      plan.completedAt = new Date();
    }

    const updated = await this.cloudMigrationRepository.save(plan);
    this.logger.log(`Migration plan ${planId} status updated`);
    return updated;
  }

  async getCostEstimate(planId: string): Promise<{
    provider: string;
    strategy: string;
    estimatedMonthlyCost: number;
    breakdown: { service: string; monthlyCost: number }[];
    currency: string;
    note: string;
  }> {
    this.logger.log(`Generating cost estimate for migration plan ${planId}`);
    const plan = await this.findOne(planId);

    const estimatedMonthlyCost = plan.estimatedMonthlyCost ?? 0;

    return {
      provider: plan.cloudProvider,
      strategy: plan.migrationStrategy,
      estimatedMonthlyCost,
      breakdown: [
        { service: 'Compute', monthlyCost: estimatedMonthlyCost * 0.6 },
        { service: 'Storage', monthlyCost: estimatedMonthlyCost * 0.25 },
        { service: 'Networking', monthlyCost: estimatedMonthlyCost * 0.15 },
      ],
      currency: 'USD',
      note: 'Stub estimate — run cloud cost calculator for production values',
    };
  }
}
