import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePlanDto } from '../src/planning/dto/create-plan.dto';

describe('CreatePlanDto', () => {
  it('accepts a minimal valid payload (sourceServerId only)', async () => {
    const dto = plainToInstance(CreatePlanDto, { sourceServerId: 'srv-01' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts a fully populated payload', async () => {
    const dto = plainToInstance(CreatePlanDto, {
      sourceServerId: 'srv-01',
      targetType: 'hyperv',
      targetSpec: { diskGb: 100 },
      rolesToMigrate: ['IIS'],
      applicationsToMigrate: ['app1'],
      estimatedDurationMinutes: 60,
      bandwidthRequiredMbps: 100,
      storageRequiredGb: 200,
      networkMapping: [],
      validationChecks: ['ping'],
      rollbackPlan: [],
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a missing sourceServerId', async () => {
    const dto = plainToInstance(CreatePlanDto, {});
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'sourceServerId')).toBe(true);
  });

  it('has no migrationProjectId or status property — those are always set server-side', () => {
    const dto = new CreatePlanDto();
    expect('migrationProjectId' in dto).toBe(false);
    expect('status' in dto).toBe(false);
  });
});
