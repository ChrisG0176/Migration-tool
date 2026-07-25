import { Test, TestingModule } from '@nestjs/testing';
import { MigrationProjectController } from '../src/migration-project/migration-project.controller';
import { MigrationProjectService } from '../src/migration-project/migration-project.service';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  getDashboardSummary: jest.fn(),
  findOne: jest.fn(),
  updateStatus: jest.fn(),
  getPhases: jest.fn(),
  advancePhase: jest.fn(),
  getTasks: jest.fn(),
  createCheckpoint: jest.fn(),
  getCheckpoints: jest.fn(),
  triggerRollback: jest.fn(),
  getRollbacks: jest.fn(),
};

describe('MigrationProjectController', () => {
  let controller: MigrationProjectController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MigrationProjectController],
      providers: [{ provide: MigrationProjectService, useValue: mockService }],
    }).compile();
    controller = module.get<MigrationProjectController>(MigrationProjectController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  it('create() delegates to service', async () => {
    const dto = { projectId: 'PRJ-1', name: 'Test', scenario: 'onprem-to-cloud' } as any;
    const proj = { id: 'p1', ...dto };
    mockService.create.mockResolvedValue(proj);
    expect(await controller.create(dto)).toBe(proj);
    expect(mockService.create).toHaveBeenCalledWith(dto);
  });

  it('findAll() delegates without projectId', async () => {
    mockService.findAll.mockResolvedValue([]);
    expect(await controller.findAll()).toEqual([]);
    expect(mockService.findAll).toHaveBeenCalledWith(undefined);
  });

  it('findAll() delegates with projectId filter', async () => {
    const projects = [{ id: 'p1' }];
    mockService.findAll.mockResolvedValue(projects);
    expect(await controller.findAll('PRJ-1')).toBe(projects);
    expect(mockService.findAll).toHaveBeenCalledWith('PRJ-1');
  });

  it('dashboard() returns summary', async () => {
    const summary = { total: 3, active: 1 };
    mockService.getDashboardSummary.mockResolvedValue(summary);
    expect(await controller.dashboard('PRJ-1')).toBe(summary);
    expect(mockService.getDashboardSummary).toHaveBeenCalledWith('PRJ-1');
  });

  it('findOne() returns project by id', async () => {
    const proj = { id: 'p1' };
    mockService.findOne.mockResolvedValue(proj);
    expect(await controller.findOne('p1')).toBe(proj);
    expect(mockService.findOne).toHaveBeenCalledWith('p1');
  });

  it('updateStatus() delegates dto and id', async () => {
    const dto = { status: 'in-progress' } as any;
    const proj = { id: 'p1', status: 'in-progress' };
    mockService.updateStatus.mockResolvedValue(proj);
    expect(await controller.updateStatus('p1', dto)).toBe(proj);
    expect(mockService.updateStatus).toHaveBeenCalledWith('p1', dto);
  });

  it('getPhases() returns phases for project', async () => {
    const phases = [{ phase: 'discovery' }];
    mockService.getPhases.mockResolvedValue(phases);
    expect(await controller.getPhases('p1')).toBe(phases);
    expect(mockService.getPhases).toHaveBeenCalledWith('p1');
  });

  it('advancePhase() derives the performer identity from the caller\'s own JWT (email)', async () => {
    const result = { phase: 'assessment', status: 'in-progress' };
    mockService.advancePhase.mockResolvedValue(result);
    await controller.advancePhase('p1', 'assessment' as any, { sub: 'user-99', email: 'user-99@example.com' } as any);
    expect(mockService.advancePhase).toHaveBeenCalledWith('p1', 'assessment', 'user-99@example.com');
  });

  it('advancePhase() falls back to the JWT subject when the token has no email claim', async () => {
    mockService.advancePhase.mockResolvedValue({});
    await controller.advancePhase('p1', 'discovery' as any, { sub: 'user-99' } as any);
    expect(mockService.advancePhase).toHaveBeenCalledWith('p1', 'discovery', 'user-99');
  });

  it('getTasks() delegates with optional phaseId', async () => {
    const tasks = [{ id: 't1' }];
    mockService.getTasks.mockResolvedValue(tasks);
    expect(await controller.getTasks('p1', 'ph-1')).toBe(tasks);
    expect(mockService.getTasks).toHaveBeenCalledWith('p1', 'ph-1');
  });

  it('createCheckpoint() creates checkpoint, deriving createdBy from the caller\'s own JWT', async () => {
    const dto = { label: 'Pre-cutover', notes: 'Ready' } as any;
    const ckpt = { id: 'ck-1', ...dto };
    mockService.createCheckpoint.mockResolvedValue(ckpt);
    const user = { sub: 'user-1', email: 'alice@example.com' } as any;
    expect(await controller.createCheckpoint('p1', dto, user)).toBe(ckpt);
    expect(mockService.createCheckpoint).toHaveBeenCalledWith('p1', dto, 'alice@example.com');
  });

  it('getCheckpoints() lists checkpoints', async () => {
    const ckpts = [{ id: 'ck-1' }];
    mockService.getCheckpoints.mockResolvedValue(ckpts);
    expect(await controller.getCheckpoints('p1')).toBe(ckpts);
    expect(mockService.getCheckpoints).toHaveBeenCalledWith('p1');
  });

  it('triggerRollback() triggers rollback, deriving triggeredBy from the caller\'s own JWT', async () => {
    const dto = { checkpointId: 'ck-1', reason: 'Test' } as any;
    const rollback = { id: 'rb-1' };
    mockService.triggerRollback.mockResolvedValue(rollback);
    const user = { sub: 'user-1', email: 'alice@example.com' } as any;
    expect(await controller.triggerRollback('p1', dto, user)).toBe(rollback);
    expect(mockService.triggerRollback).toHaveBeenCalledWith('p1', dto, 'alice@example.com');
  });

  it('getRollbacks() lists rollbacks', async () => {
    const rbs = [{ id: 'rb-1' }];
    mockService.getRollbacks.mockResolvedValue(rbs);
    expect(await controller.getRollbacks('p1')).toBe(rbs);
    expect(mockService.getRollbacks).toHaveBeenCalledWith('p1');
  });
});
