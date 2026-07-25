import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateValidationDto } from '../src/validation/dto/create-validation.dto';

describe('CreateValidationDto', () => {
  it('accepts a valid payload', async () => {
    const dto = plainToInstance(CreateValidationDto, {
      migrationProjectId: 'proj-1',
      validationType: 'connectivity',
      description: 'Ping target host',
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a missing description', async () => {
    const dto = plainToInstance(CreateValidationDto, { migrationProjectId: 'proj-1', validationType: 'connectivity' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'description')).toBe(true);
  });

  it('rejects a missing migrationProjectId', async () => {
    const dto = plainToInstance(CreateValidationDto, { validationType: 'connectivity', description: 'x' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'migrationProjectId')).toBe(true);
  });
});
