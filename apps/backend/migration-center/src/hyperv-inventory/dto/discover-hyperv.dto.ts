import { IsString, IsOptional, IsNumber, IsBoolean, IsUUID } from 'class-validator';

/**
 * Hyper-V discovery request (M0-05 / ADR-004).
 *
 * Carries a `credentialId` (managed credential of kind `winrm`) instead of
 * username/password/domain. The secret is resolved in-process by CredentialsService
 * right before the WinRM connection, so neither the request log nor the Bull job
 * payload in Redis ever contains it.
 */
export class DiscoverHyperVDto {
  @IsString()
  migrationProjectId!: string;

  @IsString()
  host!: string;

  @IsUUID()
  credentialId!: string;

  @IsOptional()
  @IsNumber()
  winrmPort?: number;

  @IsOptional()
  @IsString()
  winrmScheme?: 'http' | 'https';

  @IsOptional()
  @IsBoolean()
  ignoreSslErrors?: boolean;
}
