import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VmMigrationService } from '../src/vm-migration/vm-migration.service';
import { VmMigrationEntity } from '../src/vm-migration/entities/vm-migration.entity';
import { CreateVmMigrationDto } from '../src/vm-migration/dto/create-vm-migration.dto';

const mockRepository = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOneOrFail: jest.fn(),
});

describe('VmMigrationService', () => {
  let service: VmMigrationService;
  let repository: jest.Mocked<Repository<VmMigrationEntity>>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VmMigrationService,
        {
          provide: getRepositoryToken(VmMigrationEntity),
          useFactory: mockRepository,
        },
      ],
    }).compile();

    service = module.get<VmMigrationService>(VmMigrationService);
    repository = module.get(getRepositoryToken(VmMigrationEntity));
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create()', () => {
    it('should call repository.create and repository.save with correct data', async () => {
      const dto: CreateVmMigrationDto = {
        projectId: 'proj-123',
        sourceVm: {
          hostname: 'vm-server-01',
          hypervisor: 'vmware',
          cpuCount: 4,
          ramGb: 16,
          diskGb: 500,
          osType: 'Windows Server 2019',
        },
        targetSpec: {
          provider: 'aws',
          region: 'us-east-1',
          instanceType: 'm5.xlarge',
        },
        estimatedDowntimeMinutes: 30,
        notes: 'Test migration',
      };

      const mockEntity: Partial<VmMigrationEntity> = {
        id: 'uuid-abc-123',
        projectId: dto.projectId,
        status: 'planned',
        sourceVm: dto.sourceVm as VmMigrationEntity['sourceVm'],
        targetSpec: dto.targetSpec as VmMigrationEntity['targetSpec'],
        estimatedDowntimeMinutes: dto.estimatedDowntimeMinutes,
        notes: dto.notes,
      };

      repository.create.mockReturnValue(mockEntity as VmMigrationEntity);
      repository.save.mockResolvedValue(mockEntity as VmMigrationEntity);

      const result = await service.create(dto);

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'proj-123', status: 'planned' }),
      );
      expect(result.id).toBe('uuid-abc-123');
    });
  });

  describe('findAll()', () => {
    it('should return all migration jobs for a project ordered by createdAt DESC', async () => {
      const jobs = [
        { id: 'job-1', projectId: 'proj-123' },
        { id: 'job-2', projectId: 'proj-123' },
      ] as VmMigrationEntity[];

      repository.find.mockResolvedValue(jobs);

      const result = await service.findAll('proj-123');

      expect(repository.find).toHaveBeenCalledWith({
        where: { projectId: 'proj-123' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toHaveLength(2);
    });
  });

  describe('findOne()', () => {
    it('should return a migration job by id', async () => {
      const job = { id: 'job-1', projectId: 'proj-123' } as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      const result = await service.findOne('job-1');
      expect(result.id).toBe('job-1');
    });

    it('should throw NotFoundException when job is not found', async () => {
      repository.findOneOrFail.mockRejectedValue(new Error('Entity not found'));
      await expect(service.findOne('nonexistent-id')).rejects.toThrow('Migration job with id nonexistent-id not found');
    });
  });

  describe('updateStatus()', () => {
    it('should update status and set startedAt for in-progress', async () => {
      const job = { id: 'job-1', status: 'planned', startedAt: null, completedAt: null } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      repository.save.mockImplementation(async (e) => e as VmMigrationEntity);
      const result = await service.updateStatus('job-1', 'in-progress');
      expect(result.status).toBe('in-progress');
      expect(result.startedAt).toBeDefined();
    });

    it('should not overwrite startedAt if already set', async () => {
      const existingStart = new Date('2026-01-01');
      const job = { id: 'job-1', status: 'planned', startedAt: existingStart, completedAt: null } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      repository.save.mockImplementation(async (e) => e as VmMigrationEntity);
      const result = await service.updateStatus('job-1', 'in-progress');
      expect(result.startedAt).toEqual(existingStart);
    });

    it('should set completedAt when transitioning to complete', async () => {
      const job = { id: 'job-1', status: 'in-progress', startedAt: new Date(), completedAt: null } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      repository.save.mockImplementation(async (e) => e as VmMigrationEntity);
      const result = await service.updateStatus('job-1', 'complete');
      expect(result.completedAt).toBeDefined();
    });

    it('should set completedAt when transitioning to failed', async () => {
      const job = { id: 'job-1', status: 'in-progress', startedAt: new Date(), completedAt: null } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      repository.save.mockImplementation(async (e) => e as VmMigrationEntity);
      const result = await service.updateStatus('job-1', 'failed');
      expect(result.completedAt).toBeDefined();
    });

    it('should set completedAt when transitioning to rolled-back', async () => {
      const job = { id: 'job-1', status: 'in-progress', startedAt: new Date(), completedAt: null } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      repository.save.mockImplementation(async (e) => e as VmMigrationEntity);
      const result = await service.updateStatus('job-1', 'rolled-back');
      expect(result.completedAt).toBeDefined();
    });
  });

  describe('getStoragePlan()', () => {
    it('should return a stub storage plan based on source VM disk size', async () => {
      const job = {
        id: 'job-1',
        projectId: 'proj-123',
        sourceVm: { hostname: 'vm-server-01', hypervisor: 'vmware' as const, cpuCount: 4, ramGb: 16, diskGb: 100, osType: 'Windows Server 2019' },
        targetSpec: { provider: 'aws' as const, region: 'us-east-1' },
      } as VmMigrationEntity;

      repository.findOneOrFail.mockResolvedValue(job);
      const plan = await service.getStoragePlan('job-1');
      expect(plan.sourceDisks[0].sizeGb).toBe(100);
      expect(plan.targetDisks[0].sizeGb).toBe(100);
      expect(plan.estimatedTransferTimeHours).toBe(2);
      expect(plan.notes).toContain('Stub plan');
    });

    it('should handle entity with undefined diskGb (fallback to 0)', async () => {
      const job = {
        id: 'job-1',
        sourceVm: {},
        targetSpec: { provider: 'azure' as const },
      } as unknown as VmMigrationEntity;
      repository.findOneOrFail.mockResolvedValue(job);
      const plan = await service.getStoragePlan('job-1');
      expect(plan.sourceDisks[0].sizeGb).toBe(0);
      expect(plan.estimatedTransferTimeHours).toBe(0);
    });
  });
});