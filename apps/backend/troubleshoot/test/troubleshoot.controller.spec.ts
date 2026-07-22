import { Test, TestingModule } from '@nestjs/testing';
import { TroubleshootController } from '../src/troubleshoot/troubleshoot.controller';
import { TroubleshootService } from '../src/troubleshoot/troubleshoot.service';
import { TroubleshootSessionEntity } from '../src/troubleshoot/entities/troubleshoot-session.entity';
import { KnownIssueEntity } from '../src/troubleshoot/entities/known-issue.entity';

const mockTroubleshootService = {
  createSession: jest.fn(),
  findAllSessions: jest.fn(),
  findOneSession: jest.fn(),
  addMessage: jest.fn(),
  resolveSession: jest.fn(),
  findAllKnownIssues: jest.fn(),
  createKnownIssue: jest.fn(),
};

const makeSession = (overrides: Partial<TroubleshootSessionEntity> = {}): TroubleshootSessionEntity =>
  ({ id: 'sess-1', projectId: 'proj-1', title: 'Test', messages: [], status: 'open', ...overrides } as TroubleshootSessionEntity);

describe('TroubleshootController', () => {
  let controller: TroubleshootController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TroubleshootController],
      providers: [{ provide: TroubleshootService, useValue: mockTroubleshootService }],
    }).compile();
    controller = module.get<TroubleshootController>(TroubleshootController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('returns ok status with timestamp string', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(typeof result.timestamp).toBe('string');
    });
  });

  describe('createSession()', () => {
    it('delegates to service and returns created session', async () => {
      const dto = { projectId: 'proj-1', title: 'Network issue', description: 'Cannot reach host' };
      const session = makeSession();
      mockTroubleshootService.createSession.mockResolvedValue(session);

      const result = await controller.createSession(dto);

      expect(mockTroubleshootService.createSession).toHaveBeenCalledWith(dto);
      expect(result).toBe(session);
    });
  });

  describe('findAllSessions()', () => {
    it('returns sessions filtered by projectId', async () => {
      const sessions = [makeSession({ id: 's1' }), makeSession({ id: 's2' })];
      mockTroubleshootService.findAllSessions.mockResolvedValue(sessions);

      const result = await controller.findAllSessions('proj-1');

      expect(mockTroubleshootService.findAllSessions).toHaveBeenCalledWith('proj-1');
      expect(result).toBe(sessions);
    });

    it('returns empty array when no sessions exist', async () => {
      mockTroubleshootService.findAllSessions.mockResolvedValue([]);
      expect(await controller.findAllSessions('proj-empty')).toEqual([]);
    });
  });

  describe('findOneSession()', () => {
    it('returns the session when found', async () => {
      const session = makeSession();
      mockTroubleshootService.findOneSession.mockResolvedValue(session);

      const result = await controller.findOneSession('sess-1');

      expect(mockTroubleshootService.findOneSession).toHaveBeenCalledWith('sess-1');
      expect(result).toBe(session);
    });
  });

  describe('addMessage()', () => {
    it('passes sessionId and dto to service, returns updated session', async () => {
      const dto = { role: 'user' as const, content: 'The server is not responding' };
      const updated = makeSession({ messages: [{ role: 'user', content: dto.content, timestamp: '' }, { role: 'assistant', content: 'Try ping', timestamp: '' }] as any });
      mockTroubleshootService.addMessage.mockResolvedValue(updated);

      const result = await controller.addMessage('sess-1', dto);

      expect(mockTroubleshootService.addMessage).toHaveBeenCalledWith('sess-1', dto);
      expect(result).toBe(updated);
    });
  });

  describe('resolveSession()', () => {
    it('calls service.resolveSession with sessionId and resolution', async () => {
      const resolved = makeSession({ status: 'resolved', resolution: 'Rebooted NIC' } as any);
      mockTroubleshootService.resolveSession.mockResolvedValue(resolved);

      const result = await controller.resolveSession('sess-1', { resolution: 'Rebooted NIC' });

      expect(mockTroubleshootService.resolveSession).toHaveBeenCalledWith('sess-1', 'Rebooted NIC');
      expect(result.status).toBe('resolved');
    });
  });

  describe('findAllKnownIssues()', () => {
    it('returns all known issues from service', async () => {
      const issues = [{ id: 'ki-1', symptom: 'Crash' }] as KnownIssueEntity[];
      mockTroubleshootService.findAllKnownIssues.mockResolvedValue(issues);

      const result = await controller.findAllKnownIssues();

      expect(mockTroubleshootService.findAllKnownIssues).toHaveBeenCalledTimes(1);
      expect(result).toBe(issues);
    });
  });

  describe('createKnownIssue()', () => {
    it('delegates dto to service and returns created issue', async () => {
      const dto = { symptom: 'Timeout', resolution: 'Increase TCP timeout', affectedAssetTypes: ['server'] };
      const issue = { id: 'ki-2', ...dto } as KnownIssueEntity;
      mockTroubleshootService.createKnownIssue.mockResolvedValue(issue);

      const result = await controller.createKnownIssue(dto);

      expect(mockTroubleshootService.createKnownIssue).toHaveBeenCalledWith(dto);
      expect(result).toBe(issue);
    });
  });
});
