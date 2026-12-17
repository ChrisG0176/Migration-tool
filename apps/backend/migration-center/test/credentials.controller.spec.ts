jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { Test } from '@nestjs/testing';
import { CredentialsController } from '../src/credentials/credentials.controller';
import { CredentialsService } from '../src/credentials/credentials.service';

const ID = '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11';
const meta = { id: ID, name: 'hv', kind: 'winrm', username: 'a', domain: null };
const user = { sub: 'user-1', preferred_username: 'alice', realm_access: { roles: ['admin'] } };

describe('CredentialsController (M0-04)', () => {
  let controller: CredentialsController;
  const service = { create: jest.fn(), list: jest.fn(), get: jest.fn(), remove: jest.fn(), rotateMasterKey: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      controllers: [CredentialsController],
      providers: [{ provide: CredentialsService, useValue: service }],
    }).compile();
    controller = module.get(CredentialsController);
  });

  it('create() passes dto, JWT user and request id; returns the service metadata', async () => {
    service.create.mockResolvedValue(meta);
    const dto = { name: 'hv', kind: 'winrm' as const, username: 'a', secret: 's' };
    expect(await controller.create(dto, user, 'req-1')).toBe(meta);
    expect(service.create).toHaveBeenCalledWith(dto, user, 'req-1');
  });

  it('list() and get() delegate', async () => {
    service.list.mockResolvedValue([meta]);
    service.get.mockResolvedValue(meta);
    expect(await controller.list()).toEqual([meta]);
    expect(service.list).toHaveBeenCalledWith(undefined);
    expect(await controller.get(ID)).toBe(meta);
  });

  it('remove() passes the user for the audit actor', async () => {
    service.remove.mockResolvedValue(undefined);
    await controller.remove(ID, user, 'req-2');
    expect(service.remove).toHaveBeenCalledWith(ID, user, 'req-2');
  });

  it('rotateMasterKey() passes the authenticated tenant scope', async () => {
    service.rotateMasterKey.mockResolvedValue({ activeKeyVersion: 'v2', inspected: 1, rotated: 1 });
    await controller.rotateMasterKey(user, 'req-3', 'tenant-a');
    expect(service.rotateMasterKey).toHaveBeenCalledWith(user, 'req-3', 'tenant-a');
  });
});

describe('CredentialsModule vault provider (fail at boot)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { credentialVaultProvider } = require('../src/credentials/credentials.module');
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('throws without a master key, so the Nest container (and the service) fails to start', () => {
    delete process.env['PWT_MS_CREDENTIAL_MASTER_KEY'];
    delete process.env['PWT_MS_CREDENTIAL_MASTER_KEYS'];
    expect(() => credentialVaultProvider.useFactory()).toThrow(/PWT_MS_CREDENTIAL_MASTER_KEY/);
  });

  it('throws on a malformed key without echoing it', () => {
    process.env['PWT_MS_CREDENTIAL_MASTER_KEY'] = 'dG9vLXNob3J0LWtleS12YWx1ZQ==';
    let message = '';
    try { credentialVaultProvider.useFactory(); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/32 bytes/);
    expect(message).not.toContain('dG9vLXNob3J0');
  });

  it('builds a vault from a valid key', () => {
    process.env['PWT_MS_CREDENTIAL_MASTER_KEY'] = require('crypto').randomBytes(32).toString('base64');
    expect(credentialVaultProvider.useFactory().activeKeyVersion).toBe('v1');
  });
});
