import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ScheduleTtlDto } from '../src/dns/dto/schedule-ttl.dto';

describe('ScheduleTtlDto', () => {
  it('accepts a valid positive integer TTL and ISO date', async () => {
    const dto = plainToInstance(ScheduleTtlDto, { targetTtl: 60, scheduledAt: '2026-07-01T00:00:00Z' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a negative TTL', async () => {
    const dto = plainToInstance(ScheduleTtlDto, { targetTtl: -5, scheduledAt: '2026-07-01T00:00:00Z' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetTtl')).toBe(true);
  });

  it('rejects a non-numeric TTL', async () => {
    const dto = plainToInstance(ScheduleTtlDto, { targetTtl: 'soon', scheduledAt: '2026-07-01T00:00:00Z' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'targetTtl')).toBe(true);
  });

  it('rejects a malformed scheduledAt', async () => {
    const dto = plainToInstance(ScheduleTtlDto, { targetTtl: 60, scheduledAt: 'not-a-date' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'scheduledAt')).toBe(true);
  });
});
