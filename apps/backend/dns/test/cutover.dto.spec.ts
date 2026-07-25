import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CutoverDto } from '../src/dns/dto/cutover.dto';

describe('CutoverDto', () => {
  it('accepts a positive integer step', async () => {
    const dto = plainToInstance(CutoverDto, { step: 1 });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects step 0 (must be at least 1)', async () => {
    const dto = plainToInstance(CutoverDto, { step: 0 });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'step')).toBe(true);
  });

  it('rejects a non-integer step', async () => {
    const dto = plainToInstance(CutoverDto, { step: 'one' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'step')).toBe(true);
  });
});
