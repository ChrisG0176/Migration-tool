import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BulkCheckItemDto } from '../src/validation/dto/bulk-check-item.dto';

describe('BulkCheckItemDto', () => {
  it('accepts a valid item', async () => {
    const dto = plainToInstance(BulkCheckItemDto, { validationType: 'dns', description: 'DNS check' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('accepts an optional taskId', async () => {
    const dto = plainToInstance(BulkCheckItemDto, { validationType: 'dns', description: 'DNS check', taskId: 'task-1' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a missing description', async () => {
    const dto = plainToInstance(BulkCheckItemDto, { validationType: 'dns' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'description')).toBe(true);
  });
});
