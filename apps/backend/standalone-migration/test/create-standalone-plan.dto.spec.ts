import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateStandalonePlanDto } from '../src/standalone-migration/dto/create-standalone-plan.dto';

const validPayload = {
  migrationProjectId: 'proj-1',
  sourceServerId: 'srv-01',
  targetType: 'hyperv',
  targetSpec: { diskGb: 500, cpuCores: 4, ramGb: 16, osType: 'windows' },
};

describe('CreateStandalonePlanDto', () => {
  it('accepts a minimal valid payload', async () => {
    const dto = plainToInstance(CreateStandalonePlanDto, validPayload);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects an invalid targetType', async () => {
    const dto = plainToInstance(CreateStandalonePlanDto, { ...validPayload, targetType: 'quantum-cloud' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetType')).toBe(true);
  });

  it('rejects a missing targetSpec', async () => {
    const { targetSpec, ...rest } = validPayload;
    const dto = plainToInstance(CreateStandalonePlanDto, rest);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetSpec')).toBe(true);
  });

  it('accepts optional fields when provided', async () => {
    const dto = plainToInstance(CreateStandalonePlanDto, {
      ...validPayload,
      rolesToMigrate: ['IIS'],
      applicationsToMigrate: ['app1'],
      estimatedDurationMinutes: 60,
      bandwidthRequiredMbps: 100,
      storageRequiredGb: 500,
      networkMapping: [],
    });
    expect(await validate(dto)).toHaveLength(0);
  });
});
