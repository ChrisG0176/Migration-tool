import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HyperVHostEntity } from './entities/hyperv-host.entity';
import {
  CREDENTIAL_REFERENCE_CHECKERS,
  type CredentialReferenceChecker,
} from '../credentials/credentials.types';

/**
 * Makes `DELETE /credentials/:id` answer 409 while a Hyper-V host references the credential
 * (hyperv_hosts.credentialId, FK ON DELETE RESTRICT). Registers itself into the shared
 * CREDENTIAL_REFERENCE_CHECKERS array that CredentialsModule exports.
 */
@Injectable()
export class HyperVHostCredentialReferenceChecker implements CredentialReferenceChecker, OnModuleInit {
  readonly kind = 'hyperv-host';

  constructor(
    @InjectRepository(HyperVHostEntity) private readonly hostRepo: Repository<HyperVHostEntity>,
    @Optional() @Inject(CREDENTIAL_REFERENCE_CHECKERS) private readonly registry?: CredentialReferenceChecker[],
  ) {}

  onModuleInit(): void {
    if (this.registry && !this.registry.includes(this)) this.registry.push(this);
  }

  countReferences(credentialId: string): Promise<number> {
    return this.hostRepo.count({ where: { credentialId } });
  }
}
