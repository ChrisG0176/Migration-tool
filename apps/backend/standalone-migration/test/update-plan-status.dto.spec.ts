import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePlanStatusDto } from '../src/standalone-migration/dto/update-plan-status.dto';

describe('UpdatePlanStatusDto', () => {
  it.each(['pending', 'in-progress', 'completed', 'failed', 'paused', 'cancelled', 'rolled-back'])(
    'accepts valid status "%s"',
    async (status) => {
      const dto = plainToInstance(UpdatePlanStatusDto, { status });
      expect(await validate(dto)).toHaveLength(0);
    },
  );

  it('rejects an unknown status value', async () => {
    const dto = plainToInstance(UpdatePlanStatusDto, { status: 'bogus' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });
});
