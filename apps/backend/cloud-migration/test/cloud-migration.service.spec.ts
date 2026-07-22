import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CloudMigrationService } from '../src/cloud-migration/cloud-migration.service';
import { CloudMigrationEntity } from '../src/cloud-migration/entities/cloud-migration.entity';
import { CreateCloudMigrationDto } from '../src/cloud-migration/dto/create-cloud-migration.dto';

describe('CloudMigrationService', () => {
  let service: CloudMigrationService;
  let repository: jest.Mocked<Repository<CloudMigrationEntity>>;

  const mockEntity = {
    id: 'test-uuid-1234',
    projectId: 'proj-abc',
    status: 'planned',
    cloudProvider: 'aws',
    migrationStrategy: 'lift-and-shift',
    resourceGroups: [],
    estimatedMonthlyCost: 500,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    startedAt: null,
    completedAt: null,
  } as unknown as CloudMigrationEntity;

  beforeEach(async () => {
    const mockRepository = {
      create: jest.fn().mockReturnValue(mockEntity),
      save: jest.fn().mockResolvedValue(mockEntity),
      find: jest.fn().mockResolvedValue([mockEntity]),
      findOne: jest.fn().mockResolvedValue(mockEntity),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CloudMigrationService,
        {
          provide: getRepositoryToken(CloudMigrationEntity),
          useValue: mockRepository,
        },
      ],
    }).compile();

    service = module.get<CloudMigrationService>(CloudMigrationService);
    repository = module.get(getRepositoryToken(CloudMigrationEntity));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create()', () => {
    it('should call repository.save() and return the saved entity', async () => {
      const dto: CreateCloudMigrationDto = {
        projectId: 'proj-abc',
        cloudProvider: 'aws',
        migrationStrategy: 'lift-and-shift',
        resourceGroups: [],
        estimatedMonthlyCost: 500,
      };

      const result = await service.create(dto);

      expect(repository.create).toHaveBeenCalledWith(dto);
      expect(repository.save).toHaveBeenCalledWith(mockEntity);
      expect(result).toEqual(mockEntity);
    });
  });

  describe('findAll()', () => {
    it('should return an array of migration plans for a project', async () => {
      const result = await service.findAll('proj-abc');

      expect(repository.find).toHaveBeenCalledWith({
        where: { projectId: 'proj-abc' },
        order: { createdAt: 'DESC' },
      });
      expect(result).toEqual([mockEntity]);
    });
  });

  describe('findOne()', () => {
    it('should return a migration plan by id', async () => {
      const result = await service.findOne('test-uuid-1234');

      expect(repository.findOne).toHaveBeenCalledWith({
        where: { id: 'test-uuid-1234' },
      });
      expect(result).toEqual(mockEntity);
    });

    it('should throw NotFoundException when plan does not exist', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(service.findOne('nonexistent-id')).rejects.toThrow(
        'Migration plan nonexistent-id not found',
      );
    });
  });

  describe('updateStatus()', () => {
    it('should update status and set startedAt when transitioning to in-progress', async () => {
      const plan = { ...mockEntity, status: 'planned', startedAt: null, completedAt: null };
      repository.findOne.mockResolvedValueOnce(plan as unknown as CloudMigrationEntity);
      (repository.save as jest.Mock).mockImplementationOnce(async (p: unknown) => p);

      const result = await service.updateStatus('test-uuid-1234', { status: 'in-progress' });
      expect(result.status).toBe('in-progress');
      expect(result.startedAt).toBeInstanceOf(Date);
    });

    it('should not overwrite startedAt if already set', async () => {
      const existingDate = new Date('2026-01-01');
      const plan = { ...mockEntity, status: 'in-progress', startedAt: existingDate, completedAt: null };
      repository.findOne.mockResolvedValueOnce(plan as unknown as CloudMigrationEntity);
      (repository.save as jest.Mock).mockImplementationOnce(async (p: unknown) => p);

      const result = await service.updateStatus('test-uuid-1234', { status: 'in-progress' });
      expect(result.startedAt).toEqual(existingDate);
    });

    it('should set completedAt when transitioning to complete', async () => {
      const plan = { ...mockEntity, status: 'in-progress', startedAt: new Date(), completedAt: null };
      repository.findOne.mockResolvedValueOnce(plan as unknown as CloudMigrationEntity);
      (repository.save as jest.Mock).mockImplementationOnce(async (p: unknown) => p);

      const result = await service.updateStatus('test-uuid-1234', { status: 'complete' });
      expect(result.status).toBe('complete');
      expect(result.completedAt).toBeInstanceOf(Date);
    });

    it('should set completedAt when transitioning to failed', async () => {
      const plan = { ...mockEntity, status: 'in-progress', startedAt: new Date(), completedAt: null };
      repository.findOne.mockResolvedValueOnce(plan as unknown as CloudMigrationEntity);
      (repository.save as jest.Mock).mockImplementationOnce(async (p: unknown) => p);

      const result = await service.updateStatus('test-uuid-1234', { status: 'failed' });
      expect(result.status).toBe('failed');
      expect(result.completedAt).toBeInstanceOf(Date);
    });
  });

  describe('getCostEstimate()', () => {
    it('should return a cost estimate breakdown for a migration plan', async () => {
      const result = await service.getCostEstimate('test-uuid-1234');

      expect(result.provider).toBe('aws');
      expect(result.strategy).toBe('lift-and-shift');
      expect(result.estimatedMonthlyCost).toBe(500);
      expect(result.breakdown).toHaveLength(3);
      expect(result.breakdown[0]).toEqual({ service: 'Compute', monthlyCost: 300 });
      expect(result.breakdown[1]).toEqual({ service: 'Storage', monthlyCost: 125 });
      expect(result.breakdown[2]).toEqual({ service: 'Networking', monthlyCost: 75 });
      expect(result.currency).toBe('USD');
    });
  });
});
