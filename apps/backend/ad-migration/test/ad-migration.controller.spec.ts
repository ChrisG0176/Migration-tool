import { Test, TestingModule } from '@nestjs/testing';
import { AdMigrationController } from '../src/ad-migration/ad-migration.controller';
import { AdMigrationService } from '../src/ad-migration/ad-migration.service';
import { AdMigrationEntity } from '../src/ad-migration/entities/ad-migration.entity';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  updateStatus: jest.fn(),
  triggerLdapScan: jest.fn(),
};

const makeJob = (overrides: Partial<AdMigrationEntity> = {}): AdMigrationEntity =>
  ({
    id: 'job-1',
    projectId: 'proj-1',
    sourceOu: 'OU=Users,DC=corp,DC=local',
    targetDomain: 'target.corp.com',
    status: 'planned',
    usersCount: 0,
    groupsCount: 0,
    computersCount: 0,
    gpoPoliciesCount: 0,
    ...overrides,
  } as unknown as AdMigrationEntity);

describe('AdMigrationController', () => {
  let controller: AdMigrationController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdMigrationController],
      providers: [{ provide: AdMigrationService, useValue: mockService }],
    }).compile();
    controller = module.get<AdMigrationController>(AdMigrationController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return status ok for ad-migration service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('ad-migration');
      expect(result.port).toBe(3105);
    });
  });

  describe('create()', () => {
    it('should create a new AD migration job', async () => {
      const dto = { projectId: 'proj-1', sourceOu: 'OU=Users,DC=corp,DC=local', targetDomain: 'target.corp.com' };
      const job = makeJob();
      mockService.create.mockResolvedValue(job);
      const result = await controller.create(dto as any);
      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('job-1');
    });
  });

  describe('findAll()', () => {
    it('should return all jobs for a project', async () => {
      const jobs = [makeJob(), makeJob({ id: 'job-2' })];
      mockService.findAll.mockResolvedValue(jobs);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return a job by ID', async () => {
      mockService.findOne.mockResolvedValue(makeJob());
      const result = await controller.findOne('job-1');
      expect(mockService.findOne).toHaveBeenCalledWith('job-1');
      expect(result.id).toBe('job-1');
    });
  });

  describe('updateStatus()', () => {
    it('should update job status', async () => {
      const updated = makeJob({ status: 'in-progress' as any });
      mockService.updateStatus.mockResolvedValue(updated);
      const result = await controller.updateStatus('job-1', { status: 'in-progress' } as any);
      expect(mockService.updateStatus).toHaveBeenCalledWith('job-1', 'in-progress');
      expect(result.status).toBe('in-progress');
    });
  });

  describe('triggerLdapScan()', () => {
    it('should trigger an LDAP scan', async () => {
      const updated = makeJob({ status: 'in-progress' as any, usersCount: 150 });
      mockService.triggerLdapScan.mockResolvedValue(updated);
      const result = await controller.triggerLdapScan('job-1');
      expect(mockService.triggerLdapScan).toHaveBeenCalledWith('job-1');
      expect(result.usersCount).toBe(150);
    });
  });
});
