import { Test, TestingModule } from '@nestjs/testing';
import { InstallWizardController } from '../src/install-wizard/install-wizard.controller';
import { InstallWizardService } from '../src/install-wizard/install-wizard.service';

const mockService = {
  create: jest.fn(),
  findAll: jest.fn(),
  findOne: jest.fn(),
  advanceStep: jest.fn(),
  generateExport: jest.fn(),
};

const makeWizard = (overrides = {}) => ({
  id: 'wizard-1',
  projectId: 'proj-1',
  softwareName: 'Node.js',
  version: '20.11.0',
  targetOs: 'windows',
  steps: [],
  currentStep: 0,
  status: 'not-started',
  createdAt: new Date(),
  updatedAt: new Date(),
  completedAt: undefined,
  exportUrl: undefined,
  ...overrides,
});

describe('InstallWizardController', () => {
  let controller: InstallWizardController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InstallWizardController],
      providers: [{ provide: InstallWizardService, useValue: mockService }],
    }).compile();
    controller = module.get<InstallWizardController>(InstallWizardController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return ok status for install-wizard service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('install-wizard');
    });
  });

  describe('create()', () => {
    it('should create an install wizard', async () => {
      const dto = { projectId: 'proj-1', softwareName: 'Node.js', version: '20.11.0' };
      mockService.create.mockResolvedValue(makeWizard());
      const result = await controller.create(dto as any);
      expect(mockService.create).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('wizard-1');
    });
  });

  describe('findAll()', () => {
    it('should list all wizards for a project', async () => {
      mockService.findAll.mockResolvedValue([makeWizard()]);
      const result = await controller.findAll('proj-1');
      expect(mockService.findAll).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(1);
    });
  });

  describe('findOne()', () => {
    it('should return a wizard by ID', async () => {
      mockService.findOne.mockResolvedValue(makeWizard());
      const result = await controller.findOne('wizard-1');
      expect(mockService.findOne).toHaveBeenCalledWith('wizard-1');
      expect(result.id).toBe('wizard-1');
    });
  });

  describe('advanceStep()', () => {
    it('should advance the current step', async () => {
      const updated = makeWizard({ status: 'in-progress', currentStep: 1 });
      mockService.advanceStep.mockResolvedValue(updated);
      const dto = { stepCompleted: true };
      const result = await controller.advanceStep('wizard-1', dto as any);
      expect(mockService.advanceStep).toHaveBeenCalledWith('wizard-1', dto);
      expect(result.currentStep).toBe(1);
    });

    it('should return complete status when all steps are done', async () => {
      const updated = makeWizard({ status: 'complete', currentStep: 1 });
      mockService.advanceStep.mockResolvedValue(updated);
      const result = await controller.advanceStep('wizard-1', { stepCompleted: true } as any);
      expect(result.status).toBe('complete');
    });
  });

  describe('generateExport()', () => {
    it('should return exportUrl and message', async () => {
      const exportResult = { exportUrl: '/exports/wizard-1.docx', message: 'Export queued' };
      mockService.generateExport.mockResolvedValue(exportResult);
      const result = await controller.generateExport('wizard-1');
      expect(mockService.generateExport).toHaveBeenCalledWith('wizard-1');
      expect(result.exportUrl).toBe('/exports/wizard-1.docx');
    });
  });
});
