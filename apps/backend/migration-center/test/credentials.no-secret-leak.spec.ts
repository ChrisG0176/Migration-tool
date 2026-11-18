// M0-04 acceptance "Public API never returns secret": serialise every public response of the
// credentials API (and validation errors) and assert no secret field or value appears.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { randomBytes } from 'crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CredentialVault } from '@pwt-ms/credential-vault';
import { CredentialsController } from '../src/credentials/credentials.controller';
import { CredentialsService } from '../src/credentials/credentials.service';
import { CreateCredentialDto } from '../src/credentials/dto/create-credential.dto';
import { makeInMemoryCredentialRepo } from './helpers/in-memory-credential-repo';

const SECRET = 'Sup3r-Secret-Value-123';
const PASSPHRASE = 'Passphrase-Value-456';
const FORBIDDEN_KEYS = /"(secret|ciphertext|password|passphrase|encryptedDataKey|authTag|iv)"\s*:/i;
const user = { sub: 'user-1', preferred_username: 'alice', realm_access: { roles: ['admin'] } };

function assertClean(response: unknown): void {
  const json = JSON.stringify(response) ?? '';
  expect(json).not.toMatch(FORBIDDEN_KEYS);
  expect(json).not.toContain(SECRET);
  expect(json).not.toContain(PASSPHRASE);
  expect(json).not.toContain('pwtcv1.');
}

describe('Credentials public API never returns secrets (M0-04)', () => {
  let controller: CredentialsController;

  beforeEach(() => {
    const vault = CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') });
    const service = new CredentialsService(makeInMemoryCredentialRepo() as never, vault, { record: jest.fn() } as never, []);
    controller = new CredentialsController(service);
  });

  it('POST, GET list, GET by id and DELETE responses contain no secret field or value', async () => {
    const created = await controller.create(
      { name: 'linux-key', kind: 'ssh-key', username: 'root', secret: SECRET, passphrase: PASSPHRASE }, user, 'r1');
    const createdWinrm = await controller.create({ name: 'hv', kind: 'winrm', username: 'admin', secret: SECRET }, user, 'r2');
    const responses: unknown[] = [
      created,
      createdWinrm,
      await controller.list(),
      await controller.get(created.id),
      await controller.remove(createdWinrm.id, user, 'r3'),
    ];
    expect(Object.keys(created).sort()).toEqual([
      'createdAt', 'createdBy', 'domain', 'id', 'keyVersion', 'kind', 'lastUsedAt',
      'migrationProjectId', 'name', 'updatedAt', 'username',
    ]);
    responses.forEach(assertClean);
  });

  it('validation errors for a create body never echo the secret', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
    const bodies = [
      { name: '!bad name', kind: 'winrm', username: 'a', secret: SECRET },
      { name: 'ok', kind: 'nope', username: 'a', secret: SECRET, passphrase: PASSPHRASE },
      { name: 'ok', kind: 'winrm', username: 'a', secret: SECRET, extra: SECRET },
      { name: 'ok', kind: 'winrm', username: 'a', secret: 'x'.repeat(64 * 1024 + 1) },
    ];
    for (const body of bodies) {
      const err = await pipe
        .transform(body, { type: 'body', metatype: CreateCredentialDto })
        .then(() => undefined, (e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const response = (err as BadRequestException).getResponse();
      assertClean(response);
      expect(JSON.stringify(response)).not.toContain('xxxxxxxx');
    }
  });
});
