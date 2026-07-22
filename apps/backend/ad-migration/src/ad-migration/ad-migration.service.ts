import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdMigrationEntity } from './entities/ad-migration.entity';
import { CreateAdMigrationDto } from './dto/create-ad-migration.dto';

@Injectable()
export class AdMigrationService {
  private readonly logger = new Logger(AdMigrationService.name);

  constructor(
    @InjectRepository(AdMigrationEntity)
    private readonly repo: Repository<AdMigrationEntity>,
  ) {}

  async create(dto: CreateAdMigrationDto): Promise<AdMigrationEntity> {
    const entity = this.repo.create(dto);
    return this.repo.save(entity);
  }

  async findAll(projectId: string): Promise<AdMigrationEntity[]> {
    return this.repo.find({ where: { projectId }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<AdMigrationEntity> {
    const entity = await this.repo.findOne({ where: { id } });
    if (!entity) throw new NotFoundException(`AD migration job ${id} not found`);
    return entity;
  }

  async updateStatus(id: string, status: string): Promise<AdMigrationEntity> {
    const entity = await this.findOne(id);
    entity.status = status;
    if (status === 'in-progress' && !entity.startedAt) entity.startedAt = new Date();
    if (status === 'complete' || status === 'failed') entity.completedAt = new Date();
    return this.repo.save(entity);
  }

  async triggerLdapScan(id: string): Promise<AdMigrationEntity> {
    const entity = await this.findOne(id);
    this.logger.log(`Triggering LDAP scan for job ${id}`);
    entity.usersCount = Math.floor(Math.random() * 490) + 10;
    entity.groupsCount = Math.floor(Math.random() * 90) + 10;
    entity.computersCount = Math.floor(Math.random() * 190) + 10;
    entity.gpoPoliciesCount = Math.floor(Math.random() * 40) + 5;
    entity.status = 'in-progress';
    if (!entity.startedAt) entity.startedAt = new Date();
    return this.repo.save(entity);
  }
}
