import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GenerateRecommendationDto } from '../src/planning/dto/generate-recommendation.dto';

describe('GenerateRecommendationDto', () => {
  it.each([
    'migration-summary',
    'infrastructure-summary',
    'migration-runbook',
    'rollback-plan',
    'validation-checklist',
    'post-migration-tasks',
    'executive-summary',
    'technical-summary',
  ])('accepts valid generation type "%s"', async (type) => {
    const dto = plainToInstance(GenerateRecommendationDto, { type, params: { projectName: 'x' } });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects an unknown generation type', async () => {
    const dto = plainToInstance(GenerateRecommendationDto, { type: 'runbook', params: {} });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'type')).toBe(true);
  });

  it('rejects a non-object params field', async () => {
    const dto = plainToInstance(GenerateRecommendationDto, { type: 'migration-runbook', params: 'not-an-object' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'params')).toBe(true);
  });
});
