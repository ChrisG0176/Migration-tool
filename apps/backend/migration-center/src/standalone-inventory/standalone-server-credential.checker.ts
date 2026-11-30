import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StandaloneServerEntity } from './entities/standalone-server.entity';
import {
  CREDENTIAL_REFERENCE_CHECKERS,
  type CredentialReferenceChecker,
} from '../credentials/credentials.types';

/**
 * Makes `DELETE /credentials/:id` answer 409 while a physical server references the credential
 * (standalone_servers.credentialId, FK ON DELETE RESTRICT). Registers itself into the shared
 * CREDENTIAL_REFERENCE_CHECKERS array that CredentialsModule exports (same pattern as M1).
 */
@Injectable()
export class StandaloneServerCredentialReferenceChecker implements CredentialReferenceChecker, OnModuleInit {
  readonly kind = 'physical-server';

  constructor(
    @InjectRepository(StandaloneServerEntity) private readonly serverRepo: Repository<StandaloneServerEntity>,
    @Optional() @Inject(CREDENTIAL_REFERENCE_CHECKERS) private readonly registry?: CredentialReferenceChecker[],
  ) {}

  onModuleInit(): void {
    if (this.registry && !this.registry.includes(this)) this.registry.push(this);
  }

  countReferences(credentialId: string): Promise<number> {
    return this.serverRepo.count({ where: { credentialId } });
  }
}
