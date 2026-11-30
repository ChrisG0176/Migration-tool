// M2-05: class-validator rules of the physical server DTOs (incl. the §4b amendment: PATCH osFamily).
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterPhysicalServerDto, UpdatePhysicalServerDto } from '../src/standalone-inventory/dto/server.dto';

const errorsOf = async (cls: new () => object, body: Record<string, unknown>) =>
  (await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

describe('physical server DTOs', () => {
  const valid = { migrationProjectId: '7a2d3c9f-2e8b-4d8f-8c2b-4f6a8b0d1e22', address: 'srv01.lab.example.test', osFamily: 'linux', credentialId: '3e9a9a6f-7c6c-4dab-8d88-5c7a1c3f4d44' };

  it('register: valid body passes; family, address, port and unknown fields are validated', async () => {
    expect(await errorsOf(RegisterPhysicalServerDto, valid)).toEqual([]);
    expect(await errorsOf(RegisterPhysicalServerDto, { ...valid, osFamily: 'bsd' })).toEqual(['osFamily']);
    expect(await errorsOf(RegisterPhysicalServerDto, { ...valid, address: 'https://srv01:22/x' })).toEqual(['address']);
    expect(await errorsOf(RegisterPhysicalServerDto, { ...valid, port: 70000 })).toEqual(['port']);
    expect(await errorsOf(RegisterPhysicalServerDto, { ...valid, sshHostKeySha256: 'SHA256:x' })).toEqual(['sshHostKeySha256']);
  });

  it('update: osFamily accepts windows|linux only; null port allowed; resetHostKey boolean', async () => {
    expect(await errorsOf(UpdatePhysicalServerDto, { osFamily: 'windows' })).toEqual([]);
    expect(await errorsOf(UpdatePhysicalServerDto, { osFamily: 'linux', credentialId: valid.credentialId, port: null })).toEqual([]);
    expect(await errorsOf(UpdatePhysicalServerDto, { osFamily: 'bare-metal' })).toEqual(['osFamily']);
    expect(await errorsOf(UpdatePhysicalServerDto, { resetHostKey: 'yes' })).toEqual(['resetHostKey']);
    expect(await errorsOf(UpdatePhysicalServerDto, { migrationProjectId: valid.migrationProjectId })).toEqual(['migrationProjectId']);
  });
});
