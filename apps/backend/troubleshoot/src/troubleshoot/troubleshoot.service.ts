import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { TroubleshootSessionEntity, SessionMessage } from './entities/troubleshoot-session.entity';
import { KnownIssueEntity } from './entities/known-issue.entity';
import { CreateSessionDto } from './dto/create-session.dto';
import { AddMessageDto } from './dto/add-message.dto';
import { CreateKnownIssueDto } from './dto/create-known-issue.dto';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';

@Injectable()
export class TroubleshootService {
  private readonly logger = new Logger(TroubleshootService.name);

  constructor(
    @InjectRepository(TroubleshootSessionEntity)
    private readonly sessionRepo: Repository<TroubleshootSessionEntity>,
    @InjectRepository(KnownIssueEntity)
    private readonly knownIssueRepo: Repository<KnownIssueEntity>,
    private readonly configService: ConfigService,
  ) {}

  async createSession(dto: CreateSessionDto): Promise<TroubleshootSessionEntity> {
    this.logger.log(`Creating troubleshoot session for project: ${dto.projectId}`);
    const session = this.sessionRepo.create({
      projectId: dto.projectId,
      title: dto.title,
      description: dto.description ?? '',
      assetIds: dto.assetIds ?? [],
      messages: [],
      status: 'open',
    });
    return this.sessionRepo.save(session) as Promise<TroubleshootSessionEntity>;
  }

  async findAllSessions(projectId: string): Promise<TroubleshootSessionEntity[]> {
    this.logger.log(`Listing sessions for project: ${projectId}`);
    return this.sessionRepo.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOneSession(sessionId: string): Promise<TroubleshootSessionEntity> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException(`Session with id "${sessionId}" not found`);
    }
    return session;
  }

  async addMessage(
    sessionId: string,
    dto: AddMessageDto,
  ): Promise<TroubleshootSessionEntity> {
    const session = await this.findOneSession(sessionId);

    const userMessage: SessionMessage = {
      role: 'user',
      content: dto.content,
      timestamp: new Date().toISOString(),
    };

    session.messages = [...session.messages, userMessage];
    this.logger.log(`Added user message to session: ${sessionId}`);

    const chatMessages = session.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const provider = this.configService.get<string>('PWT_MS_AI_PROVIDER') ?? 'claude';
    const apiKey = this.configService.get<string>('PWT_MS_AI_API_KEY');
    const model = this.configService.get<string>('PWT_MS_AI_MODEL') ?? 'claude-sonnet-4-6';

    this.logger.log(`Calling AI adapter (provider: ${provider}, model: ${model})`);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adapter = AiAdapterFactory.create({ provider: provider as any, apiKey, model });
    const systemPrompt = 'You are a helpful IT troubleshooting assistant. Diagnose issues and suggest solutions concisely.';
    const userContent = chatMessages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    const aiResponseContent = await adapter.chat(systemPrompt, userContent);

    const assistantMessage: SessionMessage = {
      role: 'assistant',
      content: aiResponseContent,
      timestamp: new Date().toISOString(),
    };

    session.messages = [...session.messages, assistantMessage];
    this.logger.log(`Appended AI response to session: ${sessionId}`);

    return this.sessionRepo.save(session);
  }

  async resolveSession(
    sessionId: string,
    resolution: string,
  ): Promise<TroubleshootSessionEntity> {
    const session = await this.findOneSession(sessionId);
    session.status = 'resolved';
    session.resolution = resolution;
    this.logger.log(`Resolved session: ${sessionId}`);
    return this.sessionRepo.save(session);
  }

  async findAllKnownIssues(): Promise<KnownIssueEntity[]> {
    this.logger.log('Listing all known issues');
    return this.knownIssueRepo.find({ order: { createdAt: 'DESC' } });
  }

  async createKnownIssue(dto: CreateKnownIssueDto): Promise<KnownIssueEntity> {
    this.logger.log(`Creating known issue: ${dto.symptom.substring(0, 60)}`);
    const issue = this.knownIssueRepo.create({
      symptom: dto.symptom,
      resolution: dto.resolution,
      affectedAssetTypes: dto.affectedAssetTypes ?? [],
      tags: dto.tags ?? [],
    });
    return this.knownIssueRepo.save(issue);
  }
}
