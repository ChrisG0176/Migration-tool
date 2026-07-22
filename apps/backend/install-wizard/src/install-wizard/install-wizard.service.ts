import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InstallWizardEntity } from './entities/install-wizard.entity';
import { CreateInstallWizardDto } from './dto/create-install-wizard.dto';
import { AdvanceStepDto } from './dto/advance-step.dto';

@Injectable()
export class InstallWizardService {
  private readonly logger = new Logger(InstallWizardService.name);

  constructor(
    @InjectRepository(InstallWizardEntity)
    private readonly wizardRepo: Repository<InstallWizardEntity>,
  ) {}

  async create(dto: CreateInstallWizardDto): Promise<InstallWizardEntity> {
    this.logger.log(`Creating install wizard for project ${dto.projectId}, software: ${dto.softwareName}`);

    const wizard = this.wizardRepo.create({
      projectId: dto.projectId,
      softwareName: dto.softwareName,
      version: dto.version,
      targetOs: dto.targetOs ?? 'windows',
      steps: dto.steps ?? [],
      currentStep: 0,
      status: 'not-started',
    });

    const saved = await this.wizardRepo.save(wizard);
    this.logger.log(`Install wizard created with ID: ${saved.id}`);
    return saved;
  }

  async findAll(projectId: string): Promise<InstallWizardEntity[]> {
    if (!projectId) {
      throw new BadRequestException('projectId query parameter is required');
    }

    this.logger.log(`Fetching all wizards for project ${projectId}`);
    return this.wizardRepo.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<InstallWizardEntity> {
    this.logger.log(`Fetching wizard ${id}`);
    const wizard = await this.wizardRepo.findOne({ where: { id } });

    if (!wizard) {
      throw new NotFoundException(`Install wizard with ID "${id}" not found`);
    }

    return wizard;
  }

  async advanceStep(
    id: string,
    dto: AdvanceStepDto,
  ): Promise<InstallWizardEntity> {
    this.logger.log(`Advancing step for wizard ${id}, stepCompleted: ${dto.stepCompleted}`);

    const wizard = await this.findOne(id);
    const steps = [...wizard.steps];

    if (steps.length > 0 && wizard.currentStep < steps.length) {
      steps[wizard.currentStep] = {
        ...steps[wizard.currentStep],
        completed: dto.stepCompleted,
      };
    }

    const nextStep = wizard.currentStep + 1;

    if (nextStep >= steps.length) {
      wizard.status = 'complete';
      wizard.completedAt = new Date();
      wizard.currentStep = steps.length;
      this.logger.log(`Wizard ${id} completed all steps`);
    } else {
      wizard.status = 'in-progress';
      wizard.currentStep = nextStep;
      this.logger.log(`Wizard ${id} advanced to step ${nextStep}`);
    }

    wizard.steps = steps;
    return this.wizardRepo.save(wizard);
  }

  async generateExport(id: string): Promise<{ exportUrl: string; message: string }> {
    this.logger.log(`Generating export for wizard ${id}`);

    const wizard = await this.findOne(id);
    const exportUrl = `/exports/${wizard.id}.docx`;

    wizard.exportUrl = exportUrl;
    await this.wizardRepo.save(wizard);

    this.logger.log(`Export queued for wizard ${id}, url: ${exportUrl}`);
    return { exportUrl, message: 'Export queued' };
  }
}
