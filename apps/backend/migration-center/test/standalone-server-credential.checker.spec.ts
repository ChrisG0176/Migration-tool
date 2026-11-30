// M2-05: DELETE /credentials/:id → 409 while a physical server references the credential.
// Real CredentialsService + vault; the checker registers itself into the shared
// CREDENTIAL_REFERENCE_CHECKERS array exported by CredentialsModule (as the M1 Hyper-V checker).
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
import { StandaloneServerEntity } from '../src/standalone-inventory/entities/standalone-server.entity';
import { StandaloneServerCredentialReferenceChecker } from '../src/standalone-inventory/standalone-server-credential.checker';
import { InMemoryStandaloneDb } from './helpers/standalone-in-memory-db';
import { makeInMemoryCredentialRepo } from './helpers/in-memory-credential-repo';

const admin = { sub: 'admin-1', realm_access: { roles: ['admin'] } };
const audit = { record: jest.fn().mockResolvedValue(undefined) };

@Global()
@Module({
  providers: [{ provide: AuditService, useValue: audit }, { provide: InternalAuthService, useValue: {} }],
  exports: [AuditService, InternalAuthService],
})
class FakeAuditModule {}

describe('StandaloneServerCredentialReferenceChecker (M2-05)', () => {
  it('joins the shared registry → 409 while a physical server references the credential; delete works once unreferenced', async () => {
    const db = new InMemoryStandaloneDb();
    const credRepo = makeInMemoryCredentialRepo();
    const moduleRef = await Test.createTestingModule({
      imports: [FakeAuditModule, CredentialsModule],
      providers: [
        StandaloneServerCredentialReferenceChecker,
        { provide: getRepositoryToken(StandaloneServerEntity), useValue: db.repo(StandaloneServerEntity) },
      ],
    })
      .overrideProvider(getRepositoryToken(ManagedCredentialEntity)).useValue(credRepo)
      .overrideProvider(CREDENTIAL_VAULT).useValue(CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') }))
      .compile();
    await moduleRef.init();

    const registry = moduleRef.get<CredentialReferenceChecker[]>(CREDENTIAL_REFERENCE_CHECKERS);
    expect(registry.map((c) => c.kind)).toEqual(['physical-server']);
    moduleRef.get(StandaloneServerCredentialReferenceChecker).onModuleInit(); // idempotent
    expect(registry).toHaveLength(1);

    const credentials = moduleRef.get(CredentialsService);
    const cred = await credentials.create({ name: 'lnx-svc', kind: 'ssh-password', username: 'svc', secret: 'fake-only' }, admin);
    await db.repo(StandaloneServerEntity).save({ migrationProjectId: 'p', address: 'srv01', osFamily: 'linux', credentialId: cred.id });

    await expect(credentials.remove(cred.id, admin)).rejects.toThrow(new ConflictException('Credential is still referenced by: physical-server (1)'));
    expect(credRepo.rows.has(cred.id)).toBe(true);

    await db.repo(StandaloneServerEntity).delete({ address: 'srv01' });
    await expect(credentials.remove(cred.id, admin)).resolves.toBeUndefined();
    expect(credRepo.rows.has(cred.id)).toBe(false);
  });

  it('without a registry (optional injection) the checker is inert', () => {
    const c = new StandaloneServerCredentialReferenceChecker({ count: jest.fn() } as never, undefined);
    expect(() => c.onModuleInit()).not.toThrow();
  });
});
