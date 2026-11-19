import { Module, type FactoryProvider } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CredentialVault } from '@pwt-ms/credential-vault';
import { ManagedCredentialEntity } from './entities/managed-credential.entity';
import { CredentialsController } from './credentials.controller';
import { InternalCredentialsController } from './internal-credentials.controller';
import { CredentialsService } from './credentials.service';
import { CREDENTIAL_REFERENCE_CHECKERS, CREDENTIAL_VAULT, type CredentialReferenceChecker } from './credentials.types';

/** Builds the vault from env; throws (and so fails the Nest bootstrap) on a missing/invalid key. */
export const credentialVaultProvider: FactoryProvider<CredentialVault> = {
  provide: CREDENTIAL_VAULT,
  useFactory: (): CredentialVault => CredentialVault.fromEnv(process.env),
};

/**
 * Managed credentials (ADR-004, M0-04).
 *
 * The vault is built from `PWT_MS_CREDENTIAL_MASTER_KEY[_ID|S]` when the module is
 * instantiated, so a missing or malformed master key fails the service at boot instead
 * of at the first credential call. `AuditService` comes from the global AuditModule.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ManagedCredentialEntity])],
  controllers: [CredentialsController, InternalCredentialsController],
  providers: [
    credentialVaultProvider,
    // Shared registry: modules that store a credentialId inject this array and push their
    // checker in onModuleInit (e.g. HyperVHostCredentialReferenceChecker, M1-06).
    { provide: CREDENTIAL_REFERENCE_CHECKERS, useValue: [] as CredentialReferenceChecker[] },
    CredentialsService,
  ],
  exports: [CredentialsService, CREDENTIAL_REFERENCE_CHECKERS],
})
export class CredentialsModule {}
