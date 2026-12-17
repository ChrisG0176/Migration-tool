// M0-04: CredentialsService against a real CredentialVault (test key) and an in-memory repository.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { randomBytes } from 'crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CredentialVault, credentialAad, parseEncryptedSecret } from '@pwt-ms/credential-vault';
import { CredentialsService } from '../src/credentials/credentials.service';
import { CredentialResolutionError, type CredentialReferenceChecker } from '../src/credentials/credentials.types';
import { makeInMemoryCredentialRepo } from './helpers/in-memory-credential-repo';

const SECRET = 'Pa55w0rd!-never-leak';
const PASSPHRASE = 'key-passphrase-never-leak';
const user = { sub: 'user-1', preferred_username: 'alice', realm_access: { roles: ['admin'] } };

function makeVault(): CredentialVault {
  return CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') });
}

describe('CredentialsService (M0-04)', () => {
  let repo: ReturnType<typeof makeInMemoryCredentialRepo>;
  let vault: CredentialVault;
  let audit: { record: jest.Mock };
  let checkers: CredentialReferenceChecker[];
  let service: CredentialsService;

  beforeEach(() => {
    repo = makeInMemoryCredentialRepo();
    vault = makeVault();
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    checkers = [];
    service = new CredentialsService(repo as never, vault, audit as never, checkers);
  });

  const winrm = () => ({ name: 'hv-admin', kind: 'winrm' as const, username: 'administrator', domain: 'CORP', secret: SECRET });

  describe('create()', () => {
    it('generates a uuid, encrypts with AAD {id, kind}, stores ciphertext + keyVersion and returns metadata only', async () => {
      const meta = await service.create(winrm(), user, 'corr-1');

      expect(meta.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(meta).toEqual(expect.objectContaining({
        name: 'hv-admin', kind: 'winrm', username: 'administrator', domain: 'CORP',
        migrationProjectId: null, keyVersion: 'v1', createdBy: 'user-1', lastUsedAt: null,
      }));
      expect(meta).not.toHaveProperty('secret');
      expect(meta).not.toHaveProperty('ciphertext');

      const row = repo.rows.get(meta.id)!;
      expect(row.keyVersion).toBe('v1');
      expect(row.ciphertext.startsWith('pwtcv1.v1.')).toBe(true);
      expect(parseEncryptedSecret(row.ciphertext).keyVersion).toBe('v1');

      // AAD is bound to (id, kind): the right context decrypts, any other fails.
      const doc = JSON.parse(vault.decryptToString(row.ciphertext, credentialAad(meta.id, 'winrm')));
      expect(doc).toEqual({ v: 1, secret: SECRET });
      expect(() => vault.decrypt(row.ciphertext, credentialAad(meta.id, 'ssh-password'))).toThrow();
      expect(() => vault.decrypt(row.ciphertext, credentialAad('00000000-0000-4000-8000-000000000000', 'winrm'))).toThrow();
    });

    it('"DB dump" contains no plaintext secret or passphrase', async () => {
      await service.create(winrm(), user);
      await service.create({ name: 'linux-key', kind: 'ssh-key', username: 'root', secret: '-----BEGIN OPENSSH PRIVATE KEY-----abc', passphrase: PASSPHRASE }, user);
      const dump = JSON.stringify([...repo.rows.values()]);
      expect(dump).not.toContain(SECRET);
      expect(dump).not.toContain(PASSPHRASE);
      expect(dump).not.toContain('BEGIN OPENSSH');
    });

    it('audits credential.create with the JWT user as actor and no secret in the event', async () => {
      const meta = await service.create(winrm(), user, 'corr-1');
      expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
        actor: { id: 'user-1', username: 'alice', roles: ['admin'] },
        action: 'credential.create',
        target: { type: 'credential', id: meta.id },
        outcome: 'success',
        correlationId: 'corr-1',
      }));
      expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
    });

    it('rejects a passphrase for kinds other than ssh-key', async () => {
      await expect(service.create({ ...winrm(), passphrase: 'x' }, user)).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.rows.size).toBe(0);
    });

    it('409 on duplicate name (pre-check), audited as failure', async () => {
      await service.create(winrm(), user);
      await expect(service.create(winrm(), user)).rejects.toBeInstanceOf(ConflictException);
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'credential.create', outcome: 'failure' }));
    });

    it('409 on unique violation from the DB (race), without rethrowing the driver error', async () => {
      repo.exist.mockResolvedValueOnce(false);
      await service.create(winrm(), user);
      repo.exist.mockResolvedValueOnce(false);
      await expect(service.create(winrm(), user)).rejects.toBeInstanceOf(ConflictException);
    });

    it('a generic DB error becomes a generic 500 that does not carry ciphertext or secret', async () => {
      repo.save.mockRejectedValueOnce(Object.assign(new Error('boom'), { parameters: ['pwtcv1.x', SECRET] }));
      const err = await service.create(winrm(), user).then(() => new Error("expected rejection"), (e: Error) => e);
      expect(err.message).toBe('Credential could not be stored');
      expect(JSON.stringify(err)).not.toContain(SECRET);
    });
  });

  describe('list() / get()', () => {
    it('persists tenant ownership and hides another tenant from metadata reads', async () => {
      const tenantA = await service.create({ ...winrm(), name: 'tenant-a' }, user, undefined, 'tenant-a');
      await service.create({ ...winrm(), name: 'tenant-b' }, user, undefined, 'tenant-b');

      expect(repo.rows.get(tenantA.id)?.tenantId).toBe('tenant-a');
      expect((await service.list(undefined, 'tenant-a')).map((item) => item.id)).toEqual([tenantA.id]);
      await expect(service.get(tenantA.id, 'tenant-b')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('return metadata only and never select the ciphertext column', async () => {
      const a = await service.create(winrm(), user);
      const list = await service.list();
      expect(list).toHaveLength(1);
      expect(list[0]).not.toHaveProperty('ciphertext');
      const one = await service.get(a.id);
      expect(one.id).toBe(a.id);
      for (const call of [...repo.find.mock.calls, ...repo.findOne.mock.calls]) {
        expect((call[0] as { select?: Record<string, boolean> }).select?.['ciphertext']).toBeUndefined();
      }
    });

    it('list by migrationProjectId returns the project credentials plus global ones (M1-07 decision)', async () => {
      await service.create({ ...winrm(), migrationProjectId: '11111111-1111-4111-8111-111111111111' }, user);
      await service.create({ ...winrm(), name: 'global' }, user);
      await service.create({ ...winrm(), name: 'other-project', migrationProjectId: '22222222-2222-4222-8222-222222222222' }, user);
      expect((await service.list('11111111-1111-4111-8111-111111111111')).map((c) => c.name).sort()).toEqual(['global', winrm().name].sort());
      expect(await service.list()).toHaveLength(3);
    });

    it('get() 404 for unknown id and 400 for a non-uuid (never queries with undefined)', async () => {
      await expect(service.get('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.get(undefined as unknown as string)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('rotateMasterKey()', () => {
    it('rotates only credentials belonging to the authenticated tenant', async () => {
      const oldKey = randomBytes(32);
      const newKey = randomBytes(32);
      const oldVault = CredentialVault.fromEnv({
        PWT_MS_CREDENTIAL_MASTER_KEY: oldKey.toString('base64'),
        PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v1',
      });
      const oldService = new CredentialsService(repo as never, oldVault, audit as never, checkers);
      const tenantA = await oldService.create({ ...winrm(), name: 'tenant-a' }, user, undefined, 'tenant-a');
      const tenantB = await oldService.create({ ...winrm(), name: 'tenant-b' }, user, undefined, 'tenant-b');
      const rotatedVault = CredentialVault.fromEnv({
        PWT_MS_CREDENTIAL_MASTER_KEY: newKey.toString('base64'),
        PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v2',
        PWT_MS_CREDENTIAL_MASTER_KEYS: `v1:${oldKey.toString('base64')}`,
      });
      const manager = { update: (_entity: unknown, criteria: { id: string; tenantId?: string }, patch: Record<string, unknown>) => repo.update(criteria, patch) };
      (repo as never as { manager: { transaction: (work: (tx: typeof manager) => Promise<number>) => Promise<number> } }).manager = {
        transaction: async (work) => work(manager),
      };
      const rotatedService = new CredentialsService(repo as never, rotatedVault, audit as never, checkers);

      await expect(rotatedService.rotateMasterKey(user, 'rotation-1', 'tenant-a')).resolves.toEqual({
        activeKeyVersion: 'v2', inspected: 1, rotated: 1,
      });
      expect(repo.rows.get(tenantA.id)?.keyVersion).toBe('v2');
      expect(repo.rows.get(tenantB.id)?.keyVersion).toBe('v1');
      expect(repo.find).toHaveBeenLastCalledWith({ where: { tenantId: 'tenant-a' } });
    });
  });

  describe('remove()', () => {
    it('deletes and audits credential.delete', async () => {
      const meta = await service.create(winrm(), user);
      await service.remove(meta.id, user, 'corr-2');
      expect(repo.rows.size).toBe(0);
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({
        action: 'credential.delete', outcome: 'success', target: { type: 'credential', id: meta.id },
        actor: expect.objectContaining({ id: 'user-1' }),
      }));
    });

    it('404 for unknown id (audited failure)', async () => {
      await expect(service.remove('00000000-0000-4000-8000-000000000000', user)).rejects.toBeInstanceOf(NotFoundException);
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'credential.delete', outcome: 'failure' }));
    });

    it('409 while a reference checker reports references (hook point), nothing deleted', async () => {
      const meta = await service.create(winrm(), user);
      checkers.push({ kind: 'hyperv-host', countReferences: jest.fn().mockResolvedValue(2) });
      await expect(service.remove(meta.id, user)).rejects.toThrow('hyperv-host (2)');
      expect(repo.rows.size).toBe(1);
    });
  });

  describe('resolveSecret()', () => {
    const ctx = { actorId: 'system:hyperv-migration', purpose: 'execution', correlationId: 'corr-3' };

    it('decrypts, updates lastUsedAt and audits success', async () => {
      const meta = await service.create(winrm(), user);
      audit.record.mockClear();
      const resolved = await service.resolveSecret(meta.id, ctx);
      expect(resolved).toEqual({ id: meta.id, kind: 'winrm', username: 'administrator', domain: 'CORP', secret: SECRET });
      expect(repo.rows.get(meta.id)!.lastUsedAt).toBeInstanceOf(Date);
      expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
        actor: { id: 'system:hyperv-migration' }, action: 'credential.resolve', outcome: 'success',
        target: { type: 'credential', id: meta.id }, correlationId: 'corr-3',
      }));
      expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
    });

    it('returns the passphrase for ssh-key', async () => {
      const meta = await service.create({ name: 'k', kind: 'ssh-key', username: 'root', secret: 'PEM', passphrase: PASSPHRASE }, user);
      expect(await service.resolveSecret(meta.id, ctx)).toEqual(expect.objectContaining({ secret: 'PEM', passphrase: PASSPHRASE }));
    });

    it('zeroes the decrypted buffer after use', async () => {
      const meta = await service.create(winrm(), user);
      const spy = jest.spyOn(vault, 'decrypt');
      await service.resolveSecret(meta.id, ctx);
      const buf = spy.mock.results[0]!.value as Buffer;
      expect(buf.every((b) => b === 0)).toBe(true);
    });

    it('404 for unknown id, audited failure', async () => {
      await expect(service.resolveSecret('00000000-0000-4000-8000-000000000000', ctx)).rejects.toBeInstanceOf(NotFoundException);
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'credential.resolve', outcome: 'failure' }));
    });

    it('denies a kind outside allowedKinds (audited denied, no decryption)', async () => {
      const meta = await service.create({ name: 'k', kind: 'ssh-password', username: 'root', secret: 'x' }, user);
      const spy = jest.spyOn(vault, 'decrypt');
      await expect(service.resolveSecret(meta.id, ctx, ['winrm'])).rejects.toBeInstanceOf(BadRequestException);
      expect(spy).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'credential.resolve', outcome: 'denied' }));
    });

    it('tampered ciphertext -> generic CredentialResolutionError, vault code only in audit', async () => {
      const meta = await service.create(winrm(), user);
      const row = repo.rows.get(meta.id)!;
      // Simulate a row copied from another credential: AAD mismatch.
      const other = await service.create({ ...winrm(), name: 'other' }, user);
      row.ciphertext = repo.rows.get(other.id)!.ciphertext;

      const err = await service.resolveSecret(meta.id, ctx).then(() => new Error("expected rejection"), (e: Error) => e);
      expect(err).toBeInstanceOf(CredentialResolutionError);
      expect(err.message).toBe('Credential could not be resolved');
      expect(err.message).not.toContain('DECRYPTION_FAILED');
      expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({
        outcome: 'failure', details: expect.objectContaining({ reason: 'decrypt-failed', errorCode: 'DECRYPTION_FAILED' }),
      }));
      expect(repo.rows.get(meta.id)!.lastUsedAt).toBeNull();
    });

    it('a failing lastUsedAt update does not block resolution', async () => {
      const meta = await service.create(winrm(), user);
      repo.update.mockRejectedValueOnce(new Error('db down'));
      await expect(service.resolveSecret(meta.id, ctx)).resolves.toEqual(expect.objectContaining({ secret: SECRET }));
    });
  });
});
