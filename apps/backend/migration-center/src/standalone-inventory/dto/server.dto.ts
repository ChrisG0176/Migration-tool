import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
} from 'class-validator';
import type { PhysicalOsFamily } from '@pwt-ms/types';

export const OS_FAMILIES: readonly PhysicalOsFamily[] = ['windows', 'linux'];
export const WINRM_SCHEMES = ['https', 'http'] as const;
export type WinRmScheme = (typeof WINRM_SCHEMES)[number];

/**
 * A server address: DNS name, NetBIOS name, IPv4 or IPv6 literal. No scheme, port, path,
 * whitespace or credentials (`user@host`). The target policy (§4b) is checked in the service.
 */
export const SERVER_ADDRESS_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}))*\.?|[0-9A-Fa-f:.]+(?:%[A-Za-z0-9]+)?)$/;
const ADDRESS_MESSAGE = 'address must be a host name or IP address (no scheme, port or path)';

/** POST /standalone-inventory/servers (IMPLEMENTATION_PLAN §4b). */
export class RegisterPhysicalServerDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  migrationProjectId!: string;

  @ApiProperty({ description: 'FQDN, hostname or IP that WinRM/SSH connects to', example: 'srv-app01.lab.local' })
  @IsString()
  @MaxLength(255)
  @Matches(SERVER_ADDRESS_PATTERN, { message: ADDRESS_MESSAGE })
  address!: string;

  @ApiProperty({ enum: OS_FAMILIES })
  @IsIn(OS_FAMILIES as unknown as string[])
  osFamily!: PhysicalOsFamily;

  @ApiProperty({ format: 'uuid', description: 'Managed credential: kind winrm (windows) or ssh-password / ssh-key (linux)' })
  @IsUUID()
  credentialId!: string;

  @ApiPropertyOptional({ description: 'Default: 5986 (WinRM https), 5985 (WinRM http), 22 (SSH)', nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number | null;

  @ApiPropertyOptional({ enum: WINRM_SCHEMES, default: 'https', description: 'Windows only' })
  @IsOptional()
  @IsIn(WINRM_SCHEMES as unknown as string[])
  winrmScheme?: WinRmScheme;

  @ApiPropertyOptional({ default: true, description: 'Windows only: verify the WinRM HTTPS certificate' })
  @IsOptional()
  @IsBoolean()
  verifyCert?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Linux only: run the allow-listed read-only commands through `sudo -n`' })
  @IsOptional()
  @IsBoolean()
  useSudo?: boolean;
}

/**
 * PATCH /standalone-inventory/servers/:id. The project cannot change; `osFamily` can only be SET on a
 * legacy row whose family is NULL (Lead Architect amendment to §4b) — changing a set family is 400.
 */
export class UpdatePhysicalServerDto {
  @ApiPropertyOptional({ enum: OS_FAMILIES, description: 'Only for legacy rows with osFamily NULL; changing an already-set family → 400 (re-register instead)' })
  @IsOptional()
  @IsIn(OS_FAMILIES as unknown as string[])
  osFamily?: PhysicalOsFamily;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Matches(SERVER_ADDRESS_PATTERN, { message: ADDRESS_MESSAGE })
  address?: string;

  @ApiPropertyOptional({ nullable: true, description: 'null = family default port' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  credentialId?: string;

  @ApiPropertyOptional({ enum: WINRM_SCHEMES })
  @IsOptional()
  @IsIn(WINRM_SCHEMES as unknown as string[])
  winrmScheme?: WinRmScheme;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  verifyCert?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useSudo?: boolean;

  @ApiPropertyOptional({ description: 'ADMIN ONLY (403 otherwise): clear the pinned SSH host key (ADR-013); the next connection pins again. Audited' })
  @IsOptional()
  @IsBoolean()
  resetHostKey?: boolean;
}

/** GET /standalone-inventory/servers */
export class ListPhysicalServersQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  migrationProjectId?: string;

  @ApiPropertyOptional({ enum: OS_FAMILIES })
  @IsOptional()
  @IsIn(OS_FAMILIES as unknown as string[])
  osFamily?: PhysicalOsFamily;
}
