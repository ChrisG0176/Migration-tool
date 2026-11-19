import { IsString, IsOptional, IsBoolean, IsUUID, IsIn, IsInt, Min, Max, MaxLength, Matches } from 'class-validator';
import { HOST_ADDRESS_PATTERN, WINRM_SCHEMES, type WinRmScheme } from './host.dto';

/**
 * @deprecated Legacy request of `POST /hyperv-inventory/discover` and `/discover/sync` (kept for
 * one release, IMPLEMENTATION_PLAN §4a). Use `POST /hosts` + `POST /hosts/:id/discover`.
 *
 * Carries a `credentialId` (managed credential of kind `winrm`), never a secret (M0-05). The
 * wrapper registers the host if needed (role `source`) and then discovers it.
 */
export class DiscoverHyperVDto {
  @IsUUID()
  migrationProjectId!: string;

  @IsString()
  @MaxLength(255)
  @Matches(HOST_ADDRESS_PATTERN, { message: 'host must be a host name or IP address (no scheme, port or path)' })
  host!: string;

  @IsUUID()
  credentialId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  winrmPort?: number;

  @IsOptional()
  @IsIn(WINRM_SCHEMES as unknown as string[])
  winrmScheme?: WinRmScheme;

  @IsOptional()
  @IsBoolean()
  ignoreSslErrors?: boolean;
}
