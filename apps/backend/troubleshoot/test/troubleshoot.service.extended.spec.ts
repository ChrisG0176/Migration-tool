jest.mock('@pwt-ms/ai-adapters', () => ({
  AiAdapterFactory: {
    create: jest.fn(),
  },
}));

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import { TroubleshootService } from '../src/troubleshoot/troubleshoot.service';
import { TroubleshootSessionEntity } from '../src/troubleshoot/entities/troubleshoot-session.entity';
import { KnownIssueEntity } from '../src/troubleshoot/entities/known-issue.entity';

const makeSession = (overrides: Partial<TroubleshootSessionEntity> = {}): TroubleshootSessionEntity =>
  ({
    id: 'sess-1',
    projectId: 'proj-1',
    title: 'Test Issue',
    description: '',
    assetIds: [],
    messages: [],
    status: 'open',
    resolution: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as TroubleshootSessionEntity);

const makeSessionRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
});

const makeKnownIssueRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
});

const mockConfigService = {
  get: jest.fn((key: string) => {
    const m: Record<string, string> = {
      PWT_MS_AI_PROVIDER: 'claude',
      PWT_MS_AI_API_KEY: 'test-key',
      PWT_MS_AI_MODEL: 'claude-sonnet-4-6',
    };
    return m[key];
  }),
};

describe('TroubleshootService (extended — addMessage)', () => {
  let service: TroubleshootService;
  let sessionRepo: ReturnType<typeof makeSessionRepo>;

  beforeEach(async () => {
    sessionRepo = makeSessionRepo();
    const knownIssueRepo = makeKnownIssueRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TroubleshootService,
        { provide: getRepositoryToken(TroubleshootSessionEntity), useValue: sessionRepo },
        { provide: getRepositoryToken(KnownIssueEntity), useValue: knownIssueRepo },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();
    service = module.get<TroubleshootService>(TroubleshootService);
    jest.clearAllMocks();
  });

  describe('addMessage()', () => {
    it('appends user message and AI response to session, saves and returns updated session', async () => {
      const session = makeSession({ messages: [] });
      sessionRepo.findOne.mockResolvedValue(session);

      const mockAdapter = { chat: jest.fn().mockResolvedValue('Check your firewall rules.') };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);

      const savedSession = {
        ...session,
        messages: [
          { role: 'user', content: 'Cannot reach host', timestamp: expect.any(String) },
          { role: 'assistant', content: 'Check your firewall rules.', timestamp: expect.any(String) },
        ],
      };
      sessionRepo.save.mockResolvedValue(savedSession);

      const result = await service.addMessage('sess-1', { role: 'user', content: 'Cannot reach host' });

      expect(sessionRepo.findOne).toHaveBeenCalledWith({ where: { id: 'sess-1' } });
      expect(AiAdapterFactory.create).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'claude', apiKey: 'test-key' }),
      );
      expect(mockAdapter.chat).toHaveBeenCalledWith(
        expect.stringContaining('troubleshooting'),
        expect.stringContaining('Cannot reach host'),
      );
      expect(sessionRepo.save).toHaveBeenCalled();
      expect(result).toBe(savedSession);
    });

    it('builds user content from previous user messages plus new one', async () => {
      const session = makeSession({
        messages: [
          { role: 'user', content: 'First message', timestamp: '' },
          { role: 'assistant', content: 'First response', timestamp: '' },
        ] as any,
      });
      sessionRepo.findOne.mockResolvedValue(session);

      const mockAdapter = { chat: jest.fn().mockResolvedValue('AI follow-up') };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      sessionRepo.save.mockImplementation((v: TroubleshootSessionEntity) => Promise.resolve(v));

      await service.addMessage('sess-1', { role: 'user', content: 'Follow-up question' });

      const chatContent = mockAdapter.chat.mock.calls[0][1] as string;
      expect(chatContent).toContain('First message');
      expect(chatContent).toContain('Follow-up question');
    });

    it('throws NotFoundException when session does not exist', async () => {
      sessionRepo.findOne.mockResolvedValue(null);

      await expect(service.addMessage('missing', { role: 'user', content: 'hello' })).rejects.toThrow(NotFoundException);
      expect(AiAdapterFactory.create).not.toHaveBeenCalled();
    });

    it('defaults provider to "claude" and model to "claude-sonnet-4-6" when config returns undefined', async () => {
      const session = makeSession({ messages: [] });
      sessionRepo.findOne.mockResolvedValue(session);

      // Override config to return undefined for provider and model (covers ?? 'claude' and ?? 'claude-sonnet-4-6')
      (mockConfigService.get as jest.Mock).mockImplementation((key: string) => {
        if (key === 'PWT_MS_AI_API_KEY') return 'test-key';
        return undefined;
      });

      const mockAdapter = { chat: jest.fn().mockResolvedValue('Default provider response.') };
      (AiAdapterFactory.create as jest.Mock).mockReturnValue(mockAdapter);
      sessionRepo.save.mockImplementation((v: TroubleshootSessionEntity) => Promise.resolve(v));

      await service.addMessage('sess-1', { role: 'user', content: 'hello' });

      expect(AiAdapterFactory.create).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'claude', model: 'claude-sonnet-4-6' }),
      );
    });
  });
});
