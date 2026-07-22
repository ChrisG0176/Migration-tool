// ProWinTech Migration Suite — ad-migration service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { AdMigrationService } from '../src/ad-migration/ad-migration.service';
import { AdMigrationEntity } from '../src/ad-migration/entities/ad-migration.entity';

const makeRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
});

const makeEntity = (overrides: Partial<AdMigrationEntity> = {}): AdMigrationEntity =>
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
    startedAt: null,
    completedAt: null,
    ...overrides,
  } as unknown as AdMigrationEntity);

describe('AdMigrationService', () => {
  let service: AdMigrationService;
  let repo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    repo = makeRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdMigrationService,
        { provide: getRepositoryToken(AdMigrationEntity), useValue: repo },
      ],
    }).compile();
    service = module.get<AdMigrationService>(AdMigrationService);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('create()', () => {
    it('should create and save a new AD migration job', async () => {
      const dto = { projectId: 'proj-1', sourceOu: 'OU=Users,DC=corp,DC=local', targetDomain: 'target.corp.com' };
      const entity = makeEntity();
      repo.create.mockReturnValue(entity);
      repo.save.mockResolvedValue(entity);
      const result = await service.create(dto as any);
      expect(repo.create).toHaveBeenCalledWith(dto);
      expect(repo.save).toHaveBeenCalledWith(entity);
      expect(result.id).toBe('job-1');
    });
  });

  describe('findAll()', () => {
    it('should return jobs for a project ordered by createdAt DESC', async () => {
      const jobs = [makeEntity(), makeEntity({ id: 'job-2' })];
      repo.find.mockResolvedValue(jobs);
      const result = await service.findAll('proj-1');
      expect(repo.find).toHaveBeenCalledWith({ where: { projectId: 'proj-1' }, order: { createdAt: 'DESC' } });
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return the job when found', async () => {
      repo.findOne.mockResolvedValue(makeEntity());
      const result = await service.findOne('job-1');
      expect(result.id).toBe('job-1');
    });

    it('should throw NotFoundException when job not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateStatus()', () => {
    it('should update status and set startedAt when transitioning to in-progress', async () => {
      const entity = makeEntity({ status: 'planned', startedAt: undefined });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.updateStatus('job-1', 'in-progress');
      expect(result.status).toBe('in-progress');
      expect(result.startedAt).toBeDefined();
    });

    it('should not overwrite startedAt if already set', async () => {
      const existingStart = new Date('2026-01-01');
      const entity = makeEntity({ status: 'planned', startedAt: existingStart });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.updateStatus('job-1', 'in-progress');
      expect(result.startedAt).toEqual(existingStart);
    });

    it('should set completedAt when transitioning to complete', async () => {
      const entity = makeEntity({ status: 'in-progress' });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.updateStatus('job-1', 'complete');
      expect(result.completedAt).toBeDefined();
    });

    it('should set completedAt when transitioning to failed', async () => {
      const entity = makeEntity({ status: 'in-progress' });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.updateStatus('job-1', 'failed');
      expect(result.completedAt).toBeDefined();
    });
  });

  describe('triggerLdapScan()', () => {
    it('should update counts and set status to in-progress', async () => {
      const entity = makeEntity({ status: 'planned', startedAt: undefined });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.triggerLdapScan('job-1');
      expect(result.status).toBe('in-progress');
      expect(result.usersCount).toBeGreaterThanOrEqual(10);
      expect(result.usersCount).toBeLessThanOrEqual(500);
      expect(result.groupsCount).toBeGreaterThanOrEqual(10);
      expect(result.computersCount).toBeGreaterThanOrEqual(10);
      expect(result.gpoPoliciesCount).toBeGreaterThanOrEqual(5);
      expect(result.startedAt).toBeDefined();
    });

    it('should not overwrite startedAt if already set in LDAP scan', async () => {
      const existingStart = new Date('2026-06-01');
      const entity = makeEntity({ status: 'planned', startedAt: existingStart });
      repo.findOne.mockResolvedValue(entity);
      repo.save.mockImplementation(async (e) => e);
      const result = await service.triggerLdapScan('job-1');
      expect(result.startedAt).toEqual(existingStart);
    });
  });
});