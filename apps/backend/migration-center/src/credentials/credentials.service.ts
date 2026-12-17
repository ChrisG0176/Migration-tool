// ProWinTech Migration Suite — migration-center — managed credentials (ADR-004, M0-04)
import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  CredentialVault,
  CredentialVaultError,
  credentialAad,
  serializeEncryptedSecret,
} from '@pwt-ms/credential-vault';
import { AuditService, auditActorFromJwt, type AuditActor, type AuditJwtLike } from '@pwt-ms/audit';
import { ManagedCredentialEntity, type ManagedCredentialKind } from './entities/managed-credential.entity';
import { CreateCredentialDto } from './dto/create-credential.dto';
import {
  CREDENTIAL_REFERENCE_CHECKERS,
  CREDENTIAL_VAULT,
  CredentialResolutionError,
  type CredentialMetadata,
  type CredentialRotationResult,
  type CredentialReferenceChecker,
  type ResolveContext,
  type ResolvedCredential,
} from './credentials.types';

/** Version of the JSON document that is encrypted into `ciphertext`. */
const PAYLOAD_VERSION = 1;

interface SecretPayload {
  v: typeof PAYLOAD_VERSION;
  secret: string;
  passphrase?: string;
}

/** Columns loaded for metadata reads: the ciphertext is never selected. */
const METADATA_SELECT = {
  id: true,
  name: true,
  kind: true,
  username: true,
  domain: true,
  migrationProjectId: true,
  tenantId: true,
  keyVersion: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
  lastUsedAt: true,
} as const;

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * TypeORM treats `where: { id: undefined }` as "no condition" and would return an
 * arbitrary row; every lookup by id goes through this check first (e.g. a legacy Bull
 * job without credentialId must not resolve some other credential).
 */
function assertCredentialId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
    throw new BadRequestException('credentialId must be a UUID');
  }
}

/** Maps an entity to the public shape; an explicit allow-list so new columns never leak. */
export function toCredentialMetadata(e: ManagedCredentialEntity): CredentialMetadata {
  return {
    id: e.id,
    name: e.name,
    kind: e.kind,
    username: e.username,
    domain: e.domain ?? null,
    migrationProjectId: e.migrationProjectId ?? null,
    keyVersion: e.keyVersion,
    createdBy: e.createdBy,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    lastUsedAt: e.lastUsedAt ?? null,
  };
}

function parsePayload(plaintext: Buffer): SecretPayload {
  const doc = JSON.parse(plaintext.toString('utf8')) as Partial<SecretPayload>;
  if (!doc || doc.v !== PAYLOAD_VERSION || typeof doc.secret !== 'string' || doc.secret.length === 0) {
    throw new Error('invalid payload');
  }
  if (doc.passphrase !== undefined && typeof doc.passphrase !== 'string') throw new Error('invalid payload');
  return doc as SecretPayload;
}

/**
 * Credential store.
 *
 * Secret flow: request body -> `create()` -> JSON payload Buffer -> CredentialVault.encrypt
 * (AAD = {credentialId, kind}) -> compact string in `managed_credentials.ciphertext`.
 * The plaintext Buffer is zeroed right after encryption. Reads return metadata only.
 * `resolveSecret()` is the only path back to plaintext; it is audited on every outcome.
 *
 * JS strings cannot be wiped: the request body string and the resolved `secret` string
 * live until garbage collection. Buffers we own are zeroed.
 */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    @InjectRepository(ManagedCredentialEntity) private readonly repo: Repository<ManagedCredentialEntity>,
    @Inject(CREDENTIAL_VAULT) private readonly vault: CredentialVault,
    private readonly audit: AuditService,
    @Optional() @Inject(CREDENTIAL_REFERENCE_CHECKERS) private readonly referenceCheckers: CredentialReferenceChecker[] = [],
  ) {}

  async create(dto: CreateCredentialDto, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<CredentialMetadata> {
    const actor = auditActorFromJwt(user);
    if (dto.passphrase !== undefined && dto.kind !== 'ssh-key') {
      throw new BadRequestException('passphrase is only allowed for kind ssh-key');
    }

    if (await this.repo.exist({ where: { name: dto.name, ...(tenantId ? { tenantId } : {}) } })) {
      await this.auditCreateFailure(actor, dto, 'name-conflict', correlationId);
      throw new ConflictException('A credential with this name already exists');
    }

    // The id is generated here (no DB default) because it is bound into the AAD.
    const id = randomUUID();
    const payload: SecretPayload = { v: PAYLOAD_VERSION, secret: dto.secret };
    if (dto.passphrase !== undefined) payload.passphrase = dto.passphrase;
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    let ciphertext: string;
    let keyVersion: string;
    try {
      const encrypted = this.vault.encrypt(plaintext, credentialAad(id, dto.kind));
      ciphertext = serializeEncryptedSecret(encrypted);
      keyVersion = encrypted.keyVersion;
    } catch (err) {
      const code = err instanceof CredentialVaultError ? err.code : 'UNKNOWN';
      this.logger.error(`Credential encryption failed: ${code}`);
      await this.auditCreateFailure(actor, dto, 'encrypt-failed', correlationId);
      if (err instanceof CredentialVaultError && err.code === 'INVALID_PLAINTEXT') {
        throw new BadRequestException('secret is empty or too large');
      }
      throw new InternalServerErrorException('Credential could not be stored');
    } finally {
      plaintext.fill(0);
    }

    const entity = this.repo.create({
      id,
      migrationProjectId: dto.migrationProjectId ?? null,
      tenantId: tenantId ?? null,
      name: dto.name,
      kind: dto.kind,
      username: dto.username,
      domain: dto.domain ?? null,
      ciphertext,
      keyVersion,
      createdBy: actor.id,
      lastUsedAt: null,
    });

    let saved: ManagedCredentialEntity;
    try {
      saved = await this.repo.save(entity);
    } catch (err) {
      // Never rethrow the driver error: QueryFailedError carries the bound parameters.
      const code = (err as { code?: string; driverError?: { code?: string } })?.driverError?.code
        ?? (err as { code?: string })?.code;
      if (code === PG_UNIQUE_VIOLATION) {
        await this.auditCreateFailure(actor, dto, 'name-conflict', correlationId, id);
        throw new ConflictException('A credential with this name already exists');
      }
      this.logger.error(`Credential ${id} could not be stored: ${code ?? (err as Error)?.name ?? 'unknown'}`);
      await this.auditCreateFailure(actor, dto, 'store-failed', correlationId, id);
      throw new InternalServerErrorException('Credential could not be stored');
    }

    await this.audit.record({
      actor,
      action: 'credential.create',
      target: { type: 'credential', id },
      outcome: 'success',
      correlationId,
      details: { name: saved.name, kind: saved.kind, keyVersion, migrationProjectId: saved.migrationProjectId },
    });
    this.logger.log(`Credential ${id} created (kind=${saved.kind}, keyVersion=${keyVersion})`);
    return toCredentialMetadata(saved);
  }

  async list(migrationProjectId?: string, tenantId?: string): Promise<CredentialMetadata[]> {
    const projectScope = migrationProjectId
      ? [{ migrationProjectId }, { migrationProjectId: IsNull() }]
      : [{}];
    const rows = await this.repo.find({
      select: METADATA_SELECT,
      // A project's credentials plus global ones (migrationProjectId NULL), M1-07 decision.
      // Tenant scope is applied to every OR branch; legacy null-tenant rows are not
      // visible to tenant-scoped requests.
      where: tenantId
        ? projectScope.map((scope) => ({ ...scope, tenantId }))
        : (migrationProjectId ? projectScope : {}),
      order: { name: 'ASC' },
    });
    return rows.map(toCredentialMetadata);
  }

  async get(id: string, tenantId?: string): Promise<CredentialMetadata> {
    assertCredentialId(id);
    const row = await this.repo.findOne({ select: METADATA_SELECT, where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!row) throw new NotFoundException(`Credential ${id} not found`);
    return toCredentialMetadata(row);
  }

  /**
   * Re-encrypts every stored credential that is not under the active master key.
   * The database update is transactional; plaintext exists only in the vault call
   * and is wiped by CredentialVault.reEncrypt before the row is updated.
   */
  async rotateMasterKey(user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<CredentialRotationResult> {
    const actor = auditActorFromJwt(user);
    const rows = await this.repo.find(tenantId ? { where: { tenantId } } : {});
    const candidates = rows.filter((row) => this.vault.needsReEncryption(row.ciphertext));
    const rotated = await this.repo.manager.transaction(async (manager) => {
      let count = 0;
      for (const row of candidates) {
        const encrypted = this.vault.reEncrypt(row.ciphertext, credentialAad(row.id, row.kind));
        await manager.update(ManagedCredentialEntity, { id: row.id, ...(tenantId ? { tenantId } : {}) }, {
          ciphertext: serializeEncryptedSecret(encrypted),
          keyVersion: encrypted.keyVersion,
        });
        count += 1;
      }
      return count;
    });

    const result = { activeKeyVersion: this.vault.activeKeyVersion, inspected: rows.length, rotated };
    await this.audit.record({
      actor,
      action: 'credential.master-key.rotate',
      target: { type: 'credential-store' },
      outcome: 'success',
      correlationId,
      details: result,
    });
    this.logger.log(`Credential master-key rotation completed (inspected=${result.inspected}, rotated=${result.rotated}, activeKeyVersion=${result.activeKeyVersion})`);
    return result;
  }

  async remove(id: string, user: AuditJwtLike, correlationId?: string, tenantId?: string): Promise<void> {
    assertCredentialId(id);
    const actor = auditActorFromJwt(user);
    const target = { type: 'credential', id };
    const row = await this.repo.findOne({ select: METADATA_SELECT, where: { id, ...(tenantId ? { tenantId } : {}) } });
    if (!row) {
      await this.audit.record({ actor, action: 'credential.delete', target, outcome: 'failure', correlationId, details: { reason: 'not-found' } });
      throw new NotFoundException(`Credential ${id} not found`);
    }

    const references: string[] = [];
    for (const checker of this.referenceCheckers ?? []) {
      const count = await checker.countReferences(id);
      if (count > 0) references.push(`${checker.kind} (${count})`);
    }
    if (references.length > 0) {
      await this.audit.record({
        actor, action: 'credential.delete', target, outcome: 'failure', correlationId,
        details: { reason: 'referenced', references },
      });
      throw new ConflictException(`Credential is still referenced by: ${references.join(', ')}`);
    }

    try {
      await this.repo.delete({ id });
    } catch (err) {
      // Backstop for a reference no checker knows about (FK ON DELETE RESTRICT → 23503).
      const code = (err as { code?: string; driverError?: { code?: string } })?.driverError?.code
        ?? (err as { code?: string })?.code;
      if (code === PG_FK_VIOLATION) {
        await this.audit.record({
          actor, action: 'credential.delete', target, outcome: 'failure', correlationId,
          details: { reason: 'referenced', references: ['foreign-key'] },
        });
        throw new ConflictException('Credential is still referenced');
      }
      throw err;
    }
    await this.audit.record({
      actor, action: 'credential.delete', target, outcome: 'success', correlationId,
      details: { name: row.name, kind: row.kind },
    });
    this.logger.log(`Credential ${id} deleted`);
  }

  /**
   * Decrypts a credential. Audited as `credential.resolve` on success, failure and denial.
   * Used by the internal resolve route and by in-process workers (hyperv-inventory).
   *
   * @param allowedKinds when given, any other kind is refused (outcome `denied`, 400).
   */
  async resolveSecret(
    id: string,
    ctx: ResolveContext,
    allowedKinds?: readonly ManagedCredentialKind[],
  ): Promise<ResolvedCredential> {
    assertCredentialId(id);
    const actor: AuditActor = { id: ctx.actorId };
    const target = { type: 'credential', id };
    const base = { actor, action: 'credential.resolve', target, correlationId: ctx.correlationId } as const;
    const purpose = ctx.purpose ? { purpose: ctx.purpose } : {};

    const row = await this.repo.findOne({ where: { id, ...(ctx.tenantId ? { tenantId: ctx.tenantId } : {}) } });
    if (!row) {
      await this.audit.record({ ...base, outcome: 'failure', details: { ...purpose, reason: 'not-found' } });
      throw new NotFoundException(`Credential ${id} not found`);
    }
    if (allowedKinds && !allowedKinds.includes(row.kind)) {
      await this.audit.record({
        ...base, outcome: 'denied',
        details: { ...purpose, reason: 'kind-not-allowed', kind: row.kind, allowedKinds: [...allowedKinds] },
      });
      throw new BadRequestException(`Credential ${id} has kind ${row.kind}; expected ${allowedKinds.join(' or ')}`);
    }

    let plaintext: Buffer | undefined;
    let payload: SecretPayload;
    try {
      plaintext = this.vault.decrypt(row.ciphertext, credentialAad(row.id, row.kind));
      payload = parsePayload(plaintext);
    } catch (err) {
      // Log only the vault error code; never the message chain, ciphertext or AAD.
      const code = err instanceof CredentialVaultError ? err.code : 'INVALID_PAYLOAD';
      this.logger.error(`Credential ${id} could not be resolved: ${code}`);
      await this.audit.record({ ...base, outcome: 'failure', details: { ...purpose, reason: 'decrypt-failed', errorCode: code } });
      throw new CredentialResolutionError();
    } finally {
      plaintext?.fill(0);
    }

    try {
      await this.repo.update({ id, ...(ctx.tenantId ? { tenantId: ctx.tenantId } : {}) }, { lastUsedAt: new Date() });
    } catch (err) {
      // The audit row below is the authoritative usage record.
      this.logger.warn(`Credential ${id}: lastUsedAt could not be updated (${(err as Error)?.name ?? 'error'})`);
    }

    await this.audit.record({ ...base, outcome: 'success', details: { ...purpose, kind: row.kind, keyVersion: row.keyVersion } });

    const resolved: ResolvedCredential = {
      id: row.id,
      kind: row.kind,
      username: row.username,
      domain: row.domain ?? null,
      secret: payload.secret,
    };
    if (payload.passphrase !== undefined) resolved.passphrase = payload.passphrase;
    return resolved;
  }

  private auditCreateFailure(
    actor: AuditActor,
    dto: CreateCredentialDto,
    reason: string,
    correlationId?: string,
    id?: string,
  ): Promise<unknown> {
    return this.audit.record({
      actor,
      action: 'credential.create',
      target: { type: 'credential', ...(id ? { id } : {}) },
      outcome: 'failure',
      correlationId,
      details: { reason, name: dto.name, kind: dto.kind },
    });
  }
}
