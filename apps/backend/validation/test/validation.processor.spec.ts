import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ValidationProcessor } from '../src/validation/validation.processor';
import { MigrationValidationEntity } from '../src/validation/entities/migration-validation.entity';

const mockRepo = {
  findOne: jest.fn(),
  save: jest.fn(),
};

const makeJob = (validationId: string) => ({
  data: { validationId },
  progress: jest.fn().mockResolvedValue(undefined),
});

describe('ValidationProcessor', () => {
  let processor: ValidationProcessor;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ValidationProcessor,
        { provide: getRepositoryToken(MigrationValidationEntity), useValue: mockRepo },
      ],
    }).compile();
    processor = module.get<ValidationProcessor>(ValidationProcessor);
    jest.clearAllMocks();
  });

  it('marks connectivity checks as passed', async () => {
    mockRepo.findOne.mockResolvedValue({
      id: 'val-1',
      validationType: 'connectivity',
      description: 'Ping target host',
      status: 'running',
    });
    mockRepo.save.mockImplementation(async (v) => v);

    const result = await processor.handleRunCheck(makeJob('val-1') as any);
    expect(result.status).toBe('passed');
    expect(mockRepo.save).toHaveBeenCalled();
  });

  it('marks empty description as failed', async () => {
    mockRepo.findOne.mockResolvedValue({
      id: 'val-2',
      validationType: 'connectivity',
      description: '   ',
      status: 'running',
    });
    mockRepo.save.mockImplementation(async (v) => v);

    const result = await processor.handleRunCheck(makeJob('val-2') as any);
    expect(result.status).toBe('failed');
  });
});
