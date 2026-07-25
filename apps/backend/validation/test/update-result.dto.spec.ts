import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateResultDto } from '../src/validation/dto/update-result.dto';

describe('UpdateResultDto', () => {
  it.each(['pending', 'running', 'passed', 'failed', 'warning', 'skipped'])('accepts valid status "%s"', async (status) => {
    const dto = plainToInstance(UpdateResultDto, { status, result: 'Check completed' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts optional actualValue and durationMs', async () => {
    const dto = plainToInstance(UpdateResultDto, { status: 'failed', result: 'timeout', actualValue: 'timeout', durationMs: 5000 });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects an unknown status', async () => {
    const dto = plainToInstance(UpdateResultDto, { status: 'done', result: 'x' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });

  it('rejects a negative durationMs', async () => {
    const dto = plainToInstance(UpdateResultDto, { status: 'passed', result: 'ok', durationMs: -1 });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'durationMs')).toBe(true);
  });
});
