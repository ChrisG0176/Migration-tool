import { ValidationPipe, BadRequestException, ArgumentMetadata } from '@nestjs/common';
import { UpsertStandaloneServerDto } from '../src/standalone-inventory/dto/upsert-standalone-server.dto';

const metadata: ArgumentMetadata = { type: 'body', metatype: UpsertStandaloneServerDto, data: '' };

describe('UpsertStandaloneServerDto (ValidationPipe boundary)', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  it('accepts a valid payload with only known fields', async () => {
    const result = await pipe.transform({ hostname: 'web-01', osType: 'windows' }, metadata);
    expect(result.hostname).toBe('web-01');
  });

  it('rejects a payload that tries to set id (identity field)', async () => {
    await expect(
      pipe.transform({ hostname: 'web-01', id: 'attacker-controlled-id' }, metadata),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a payload that tries to set migrationProjectId (ownership field)', async () => {
    await expect(
      pipe.transform({ hostname: 'web-01', migrationProjectId: 'someone-elses-project' }, metadata),
    ).rejects.toThrow(BadRequestException);
  });

  it('does not carry a __proto__ payload through into the transformed instance', async () => {
    // JSON.parse creates `__proto__` as an own string key (via
    // CreateDataProperty), not a real prototype assignment, and
    // class-transformer's own key enumeration does not surface it as an
    // "excess" property to reject — but it also isn't copied onto the
    // resulting instance, so no pollution occurs either way. This is the
    // real, previously-untested guarantee: the earlier vulnerability was in
    // standalone-inventory.service.ts's blanket `Object.assign(server,
    // data, ...)`, which — unlike class-transformer's plainToInstance — DOES
    // use assignment semantics and so DOES follow the inherited __proto__
    // setter. That call has been replaced with explicit named-field
    // assignment (see the service), so there is no longer any Object.assign
    // call in the upsert path for a __proto__ payload to exploit.
    const malicious = JSON.parse('{"hostname":"web-01","__proto__":{"polluted":true}}');
    const result = await pipe.transform(malicious, metadata);
    expect((result as unknown as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(result)).toBe(UpsertStandaloneServerDto.prototype);
  });

  it('rejects a missing hostname', async () => {
    await expect(pipe.transform({ osType: 'windows' }, metadata)).rejects.toThrow(BadRequestException);
  });
});
