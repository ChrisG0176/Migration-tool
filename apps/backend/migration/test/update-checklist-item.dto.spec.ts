import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateChecklistItemDto } from '../src/migration/dto/update-checklist-item.dto';

describe('UpdateChecklistItemDto', () => {
  it.each(['pending', 'pass', 'fail', 'skip'])('accepts valid status "%s"', async (status) => {
    const dto = plainToInstance(UpdateChecklistItemDto, { status });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts an optional notes string', async () => {
    const dto = plainToInstance(UpdateChecklistItemDto, { status: 'pass', notes: 'Looks good' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects an unknown status value', async () => {
    const dto = plainToInstance(UpdateChecklistItemDto, { status: 'done' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });

  it('has no completedBy property — the global ValidationPipe (whitelist: true) strips it from any request body', () => {
    expect('completedBy' in new UpdateChecklistItemDto()).toBe(false);
  });
});
