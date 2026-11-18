import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MANAGED_CREDENTIAL_KINDS, type ManagedCredentialKind } from '../entities/managed-credential.entity';

/** Upper bound for one secret, same as the vault's MAX_PLAINTEXT_BYTES (64 KiB, SSH keys included). */
export const MAX_SECRET_LENGTH = 64 * 1024;

/**
 * Body of `POST /migration-center/credentials` (ADR-004).
 *
 * `secret` and `passphrase` are write-only: they are encrypted immediately and never
 * returned, logged or audited. class-validator messages contain the property name and
 * constraint only, never the value.
 */
export class CreateCredentialDto {
  @ApiProperty({ maxLength: 200, example: 'hv-cluster-a-admin' })
  @IsString()
  @Length(1, 200)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 ._@-]*$/, {
    message: 'name may contain letters, digits, space, ".", "_", "@" and "-" and must start with a letter or digit',
  })
  name!: string;

  @ApiProperty({ enum: MANAGED_CREDENTIAL_KINDS })
  @IsIn(MANAGED_CREDENTIAL_KINDS as unknown as string[])
  kind!: ManagedCredentialKind;

  @ApiProperty({ maxLength: 256 })
  @IsString()
  @Length(1, 256)
  username!: string;

  @ApiPropertyOptional({ maxLength: 256, description: 'Windows domain (winrm only)' })
  @IsOptional()
  @IsString()
  @Length(1, 256)
  domain?: string;

  @ApiProperty({ writeOnly: true, description: 'Password or SSH private key (PEM). Write-only, never returned.' })
  @IsString()
  @Length(1, MAX_SECRET_LENGTH)
  secret!: string;

  @ApiPropertyOptional({ writeOnly: true, description: 'Passphrase of the SSH private key (ssh-key only). Write-only.' })
  @ValidateIf((o: CreateCredentialDto) => o.passphrase !== undefined)
  @IsString()
  @MaxLength(1024)
  passphrase?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  migrationProjectId?: string;
}
