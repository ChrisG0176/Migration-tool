import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { AiAdapterFactory, AiBackendConfig } from '@pwt-ms/ai-adapters';
import { AiCoreService, PinoLoggerService } from '@pwt-ms/cloudsuite-bridge';
import { RunbookEntity } from './entities/runbook.entity';
import { GenerateRunbookDto } from './dto/generate-runbook.dto';
import { EnvConfig } from '../app.module';

@Injectable()
export class AiRunbookService {
  constructor(
    @InjectRepository(RunbookEntity)
    private readonly runbookRepository: Repository<RunbookEntity>,
    private readonly configService: ConfigService<EnvConfig>,
    private readonly aiCore: AiCoreService,
    private readonly logger: PinoLoggerService,
  ) {}

  async generate(dto: GenerateRunbookDto): Promise<RunbookEntity> {
    const provider = this.configService.get('PWT_MS_AI_PROVIDER') ?? 'claude';
    const apiKey = this.configService.get('PWT_MS_AI_API_KEY');
    const model =
      this.configService.get('PWT_MS_AI_MODEL') ?? 'claude-sonnet-4-6';
    const tenantId = dto.projectId;

    this.logger.log(
      `Generating runbook for project "${dto.projectId}" via ai-core migration agent`,
    );

    const orchestration = await this.aiCore.orchestrator.execute({
      agentId: 'agent-migration',
      prompt: `Generate migration runbook for ${dto.projectId}`,
      context: {
        tenantId,
        correlationId: `runbook-${Date.now()}`,
      },
      tools: [
        {
          toolId: 'runbook-generator',
          input: {
            projectId: dto.projectId,
            assets: dto.assets ?? [],
            waveDescription: dto.waveDescription,
          },
        },
      ],
    });

    const adapterConfig: AiBackendConfig = { provider, apiKey, model };
    const adapter = AiAdapterFactory.create(adapterConfig);

    const aiResult = await adapter.generateRunbook({
      projectName: dto.projectId,
      assets: dto.assets ?? [],
      waveDescription: dto.waveDescription,
      additionalContext: `${dto.additionalContext ?? ''}\n\nAI-Core orchestration: ${orchestration.output}`,
    });

    const runbook = this.runbookRepository.create({
      projectId: dto.projectId,
      title: dto.title,
      content: aiResult,
      assetIds: dto.assetIds ?? [],
      aiProvider: provider,
      promptTokens: 0,
      completionTokens: 0,
      status: 'draft',
    });

    const saved = await this.runbookRepository.save(runbook);
    this.logger.log(`Runbook created with id "${saved.id}"`);
    return saved;
  }

  async findAll(projectId: string): Promise<RunbookEntity[]> {
    this.logger.log(`Fetching all runbooks for project "${projectId}"`);
    return this.runbookRepository.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string): Promise<RunbookEntity> {
    const runbook = await this.runbookRepository.findOne({ where: { id } });
    if (!runbook) {
      this.logger.warn(`Runbook with id "${id}" not found`);
      throw new NotFoundException(`Runbook with id "${id}" not found`);
    }
    return runbook;
  }

  async approve(id: string): Promise<RunbookEntity> {
    const runbook = await this.findOne(id);
    runbook.status = 'approved';
    const saved = await this.runbookRepository.save(runbook);
    this.logger.log(`Runbook "${id}" approved`);
    return saved;
  }

  async remove(id: string): Promise<void> {
    const runbook = await this.findOne(id);
    await this.runbookRepository.remove(runbook);
    this.logger.log(`Runbook "${id}" removed`);
  }

  async exportMarkdown(
    id: string,
  ): Promise<{ format: string; content: string }> {
    const runbook = await this.findOne(id);
    this.logger.log(`Exporting runbook "${id}" as markdown`);
    return { format: 'markdown', content: runbook.content };
  }
}
