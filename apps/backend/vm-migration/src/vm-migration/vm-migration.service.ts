import { ConflictException, Injectable, Logger, NotFoundException, NotImplementedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VmMigrationEntity } from './entities/vm-migration.entity';
import { CreateVmMigrationDto } from './dto/create-vm-migration.dto';

@Injectable()
export class VmMigrationService {
  private readonly logger = new Logger(VmMigrationService.name);

  constructor(
    @InjectRepository(VmMigrationEntity)
    private readonly vmMigrationRepository: Repository<VmMigrationEntity>,
  ) {}

  async create(dto: CreateVmMigrationDto): Promise<VmMigrationEntity> {
    this.logger.log(`Creating migration job for project ${dto.projectId}`);
     
    const entity = this.vmMigrationRepository.create({
      projectId: dto.projectId,
      sourceVm: dto.sourceVm,
      targetSpec: dto.targetSpec,
      estimatedDowntimeMinutes: dto.estimatedDowntimeMinutes,
      notes: dto.notes,
      status: 'planned',
    });
    const saved = await this.vmMigrationRepository.save(entity);
    this.logger.log(`Migration job created with id ${saved.id}`);
    return saved;
  }

  async findAll(projectId: string): Promise<VmMigrationEntity[]> {
    this.logger.log(`Fetching migration jobs for project ${projectId}`);
    return this.vmMigrationRepository.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<VmMigrationEntity> {
    this.logger.log(`Fetching migration job ${id}`);
    try {
      return await this.vmMigrationRepository.findOneOrFail({ where: { id } });
    } catch {
      throw new NotFoundException(`Migration job with id ${id} not found`);
    }
  }

  async updateStatus(id: string, status: string): Promise<VmMigrationEntity> {
    this.logger.log(`Updating migration job ${id} status to ${status}`);
    if (status === 'complete' || status === 'failed' || status === 'rolled-back') {
      throw new ConflictException(
        `Manual terminal status '${status}' is disabled; the migration worker must record terminal state`,
      );
    }
    const entity = await this.findOne(id);

    entity.status = status;

    if (status === 'in-progress' && !entity.startedAt) {
      entity.startedAt = new Date();
    }

    const updated = await this.vmMigrationRepository.save(entity);
    this.logger.log(`Migration job ${id} status updated to ${status}`);
    return updated;
  }

  async getStoragePlan(id: string): Promise<{
    sourceDisks: { name: string; sizeGb: number; type: string }[];
    targetDisks: { name: string; sizeGb: number; type: string }[];
    estimatedTransferTimeHours: number;
    notes: string;
  }> {
    this.logger.log(`Generating storage plan for migration job ${id}`);
    await this.findOne(id);
    throw new NotImplementedException(
      `Storage planning is not implemented for legacy VM migration job ${id}; no synthetic plan was generated`,
    );
  }
}
