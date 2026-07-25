import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateWaveStatusDto } from '../src/migration/dto/update-wave-status.dto';

describe('UpdateWaveStatusDto', () => {
  it.each(['planned', 'pre-checks', 'in-progress', 'post-validation', 'complete', 'rolled-back', 'paused'])(
    'accepts valid status "%s"',
    async (status) => {
      const dto = plainToInstance(UpdateWaveStatusDto, { status });
      expect(await validate(dto)).toHaveLength(0);
    },
  );

  it('rejects an unknown status value', async () => {
    const dto = plainToInstance(UpdateWaveStatusDto, { status: 'bogus' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });
});
