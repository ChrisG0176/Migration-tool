import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { InstallWizardService } from '../src/install-wizard/install-wizard.service';
import { InstallWizardEntity } from '../src/install-wizard/entities/install-wizard.entity';
import { CreateInstallWizardDto } from '../src/install-wizard/dto/create-install-wizard.dto';

describe('InstallWizardService', () => {
  let service: InstallWizardService;
  let repo: jest.Mocked<Repository<InstallWizardEntity>>;

  const mockWizard: Partial<InstallWizardEntity> = {
    id: 'test-uuid-1234',
    projectId: 'proj-abc',
    softwareName: 'Node.js',
    version: '20.11.0',
    targetOs: 'windows',
    steps: [],
    currentStep: 0,
    status: 'not-started',
    exportUrl: undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: undefined,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InstallWizardService,
        {
          provide: getRepositoryToken(InstallWizardEntity),
          useValue: {
            create: jest.fn().mockReturnValue(mockWizard),
            save: jest.fn().mockResolvedValue(mockWizard),
            find: jest.fn().mockResolvedValue([mockWizard]),
            findOne: jest.fn().mockResolvedValue(mockWizard),
          },
        },
      ],
    }).compile();

    service = module.get<InstallWizardService>(InstallWizardService);
    repo = module.get(getRepositoryToken(InstallWizardEntity));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create()', () => {
    it('should call repo.save() and return the created wizard', async () => {
      const dto: CreateInstallWizardDto = {
        projectId: 'proj-abc',
        softwareName: 'Node.js',
        version: '20.11.0',
        targetOs: 'windows',
        steps: [],
      };

      const result = await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: dto.projectId,
          softwareName: dto.softwareName,
          version: dto.version,
          targetOs: dto.targetOs,
        }),
      );
      expect(repo.save).toHaveBeenCalledTimes(1);
      expect(result).toEqual(mockWizard);
    });

    it('should default targetOs to "windows" when not provided', async () => {
      const dto: CreateInstallWizardDto = {
        projectId: 'proj-xyz',
        softwareName: 'Git',
      };

      await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ targetOs: 'windows' }),
      );
    });

    it('should default steps to [] when not provided', async () => {
      const dto: CreateInstallWizardDto = {
        projectId: 'proj-xyz',
        softwareName: 'Git',
      };

      await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ steps: [] }),
      );
    });

    it('should default status to "not-started"', async () => {
      const dto: CreateInstallWizardDto = {
        projectId: 'proj-xyz',
        softwareName: 'Git',
      };

      await service.create(dto);

      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'not-started' }),
      );
    });
  });

  describe('findAll()', () => {
    it('should return all wizards for a given projectId', async () => {
      const result = await service.findAll('proj-abc');
      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { projectId: 'proj-abc' } }),
      );
      expect(result).toEqual([mockWizard]);
    });

    it('should throw BadRequestException when projectId is empty', async () => {
      await expect(service.findAll('')).rejects.toThrow(BadRequestException);
    });
  });

  describe('findOne()', () => {
    it('should return a wizard by ID', async () => {
      const result = await service.findOne('test-uuid-1234');
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: 'test-uuid-1234' },
      });
      expect(result).toEqual(mockWizard);
    });

    it('should throw NotFoundException when wizard does not exist', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne('nonexistent-id')).rejects.toThrow(
        'Install wizard with ID "nonexistent-id" not found',
      );
    });
  });

  describe('advanceStep()', () => {
    it('should set status to complete when advancing past the last step', async () => {
      const wizard = {
        ...mockWizard,
        steps: [{ name: 'Install', completed: false }],
        currentStep: 0,
        status: 'in-progress',
      } as unknown as InstallWizardEntity;
      repo.findOne.mockResolvedValueOnce(wizard);
      (repo.save as jest.Mock).mockImplementationOnce(async (w: unknown) => w);

      const result = await service.advanceStep('test-uuid-1234', { stepCompleted: true });
      expect(result.status).toBe('complete');
      expect(result.currentStep).toBe(1);
    });

    it('should advance to the next step when more steps remain', async () => {
      const wizard = {
        ...mockWizard,
        steps: [
          { name: 'Install', completed: false },
          { name: 'Configure', completed: false },
        ],
        currentStep: 0,
        status: 'not-started',
      } as unknown as InstallWizardEntity;
      repo.findOne.mockResolvedValueOnce(wizard);
      (repo.save as jest.Mock).mockImplementationOnce(async (w: unknown) => w);

      const result = await service.advanceStep('test-uuid-1234', { stepCompleted: true });
      expect(result.status).toBe('in-progress');
      expect(result.currentStep).toBe(1);
    });

    it('should mark step completed before advancing', async () => {
      const wizard = {
        ...mockWizard,
        steps: [
          { name: 'Install', completed: false },
          { name: 'Configure', completed: false },
        ],
        currentStep: 0,
        status: 'not-started',
      } as unknown as InstallWizardEntity;
      repo.findOne.mockResolvedValueOnce(wizard);
      (repo.save as jest.Mock).mockImplementationOnce(async (w: unknown) => w);

      const result = await service.advanceStep('test-uuid-1234', { stepCompleted: true });
      expect(result.steps[0].completed).toBe(true);
    });
  });

  describe('generateExport()', () => {
    it('should set exportUrl and return the url with message', async () => {
      const result = await service.generateExport('test-uuid-1234');
      expect(result.exportUrl).toBe('/exports/test-uuid-1234.docx');
      expect(result.message).toBe('Export queued');
      expect(repo.save).toHaveBeenCalled();
    });
  });
});
