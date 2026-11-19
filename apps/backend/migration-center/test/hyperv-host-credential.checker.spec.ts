// M1-06: DELETE /credentials/:id → 409 while a Hyper-V host references the credential.
// Real CredentialsService + vault; the checker registers itself into the shared
// CREDENTIAL_REFERENCE_CHECKERS array exported by CredentialsModule. Also covers the
// FK-violation (23503) backstop in CredentialsService.remove().
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { randomBytes } from 'crypto';
import { ConflictException, Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CredentialVault } from '@pwt-ms/credential-vault';
import { AuditService } from '@pwt-ms/audit';
import { InternalAuthService } from '@pwt-ms/internal-auth';
import { CredentialsService } from '../src/credentials/credentials.service';
import { CredentialsModule } from '../src/credentials/credentials.module';
import { CREDENTIAL_REFERENCE_CHECKERS, CREDENTIAL_VAULT, type CredentialReferenceChecker } from '../src/credentials/credentials.types';
import { ManagedCredentialEntity } from '../src/credentials/entities/managed-credential.entity';
import { HyperVHostEntity } from '../src/hyperv-inventory/entities/hyperv-host.entity';
import { HyperVHostCredentialReferenceChecker } from '../src/hyperv-inventory/hyperv-host-credential.checker';
import { InMemoryHyperVDb } from './helpers/in-memory-hyperv-db';
import { makeInMemoryCredentialRepo } from './helpers/in-memory-credential-repo';

const admin = { sub: 'admin-1', realm_access: { roles: ['admin'] } };
const audit = { record: jest.fn().mockResolvedValue(undefined) };

/** Stand-ins for the global AuditModule / InternalAuthModule wired in app.module.ts (routes are not called). */
@Global()
@Module({
  providers: [{ provide: AuditService, useValue: audit }, { provide: InternalAuthService, useValue: {} }],
  exports: [AuditService, InternalAuthService],
})
class FakeAuditModule {}

describe('HyperVHostCredentialReferenceChecker (M1-06)', () => {
  it('CredentialsModule exports a shared checker registry; the Hyper-V checker joins it → 409 while a host references the credential', async () => {
    const db = new InMemoryHyperVDb();
    const credRepo = makeInMemoryCredentialRepo();
    const moduleRef = await Test.createTestingModule({
      imports: [FakeAuditModule, CredentialsModule],
      providers: [
        HyperVHostCredentialReferenceChecker,
        { provide: getRepositoryToken(HyperVHostEntity), useValue: db.repo(HyperVHostEntity) },
      ],
    })
      .overrideProvider(getRepositoryToken(ManagedCredentialEntity)).useValue(credRepo)
      .overrideProvider(CREDENTIAL_VAULT).useValue(CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') }))
      .compile();
    await moduleRef.init();

    const registry = moduleRef.get<CredentialReferenceChecker[]>(CREDENTIAL_REFERENCE_CHECKERS);
    expect(registry.map((c) => c.kind)).toEqual(['hyperv-host']);
    moduleRef.get(HyperVHostCredentialReferenceChecker).onModuleInit(); // idempotent
    expect(registry).toHaveLength(1);

    const credentials = moduleRef.get(CredentialsService);
    const cred = await credentials.create({ name: 'hv-svc', kind: 'winrm', username: 'svc', secret: 'fake-only' }, admin);
    await db.repo(HyperVHostEntity).save({ migrationProjectId: 'p', address: 'hv01', credentialId: cred.id });

    await expect(credentials.remove(cred.id, admin)).rejects.toThrow(new ConflictException('Credential is still referenced by: hyperv-host (1)'));
    expect(credRepo.rows.has(cred.id)).toBe(true);

    await db.repo(HyperVHostEntity).delete({ address: 'hv01' });
    await expect(credentials.remove(cred.id, admin)).resolves.toBeUndefined();
    expect(credRepo.rows.has(cred.id)).toBe(false);
  });

  it('without a registry (optional injection) the checker is inert', () => {
    const c = new HyperVHostCredentialReferenceChecker({ count: jest.fn() } as never, undefined);
    expect(() => c.onModuleInit()).not.toThrow();
  });

  it('CredentialsService.remove maps an FK violation (23503) to 409 as a backstop and audits it; other errors propagate', async () => {
    const credRepo = makeInMemoryCredentialRepo();
    const vault = CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') });
    const service = new CredentialsService(credRepo as never, vault, audit as never, []);
    const cred = await service.create({ name: 'c1', kind: 'winrm', username: 'u', secret: 'fake-only' }, admin);
    credRepo.delete.mockRejectedValueOnce(Object.assign(new Error('violates foreign key constraint "FK_hyperv_hosts_credential"'), { driverError: { code: '23503' } }));
    await expect(service.remove(cred.id, admin)).rejects.toBeInstanceOf(ConflictException);
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'credential.delete', outcome: 'failure', details: { reason: 'referenced', references: ['foreign-key'] } }));
    credRepo.delete.mockRejectedValueOnce(new Error('disk full'));
    await expect(service.remove(cred.id, admin)).rejects.toThrow('disk full');
  });
});
