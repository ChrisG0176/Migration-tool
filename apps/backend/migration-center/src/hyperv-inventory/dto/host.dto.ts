import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
} from 'class-validator';
import type { HyperVHostRole } from '@pwt-ms/types';

export const HOST_ROLES: readonly HyperVHostRole[] = ['source', 'target', 'both'];
export const WINRM_SCHEMES = ['https', 'http'] as const;
export type WinRmScheme = (typeof WINRM_SCHEMES)[number];

/**
 * A host address: DNS name, NetBIOS name, IPv4 or IPv6 literal. No scheme, port, path,
 * whitespace or credentials (`user@host`) — the WinRM settings are separate fields.
 */
export const HOST_ADDRESS_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}))*\.?|[0-9A-Fa-f:.]+(?:%[A-Za-z0-9]+)?)$/;

/** POST /hyperv-inventory/hosts (IMPLEMENTATION_PLAN §4/§4a). */
export class RegisterHyperVHostDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  migrationProjectId!: string;

  @ApiProperty({ description: 'FQDN, hostname or IP that WinRM connects to', example: 'hv01.lab.local' })
  @IsString()
  @MaxLength(255)
  @Matches(HOST_ADDRESS_PATTERN, { message: 'address must be a host name or IP address (no scheme, port or path)' })
  address!: string;

  @ApiProperty({ enum: HOST_ROLES })
  @IsIn(HOST_ROLES as unknown as string[])
  role!: HyperVHostRole;

  @ApiProperty({ format: 'uuid', description: 'Managed credential of kind winrm' })
  @IsUUID()
  credentialId!: string;

  @ApiPropertyOptional({ enum: WINRM_SCHEMES, default: 'https' })
  @IsOptional()
  @IsIn(WINRM_SCHEMES as unknown as string[])
  winrmScheme?: WinRmScheme;

  @ApiPropertyOptional({ description: 'Default 5986 for https, 5985 for http' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  winrmPort?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  verifyCert?: boolean;
}

/** PATCH /hyperv-inventory/hosts/:id. The project of a host cannot change. */
export class UpdateHyperVHostDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Matches(HOST_ADDRESS_PATTERN, { message: 'address must be a host name or IP address (no scheme, port or path)' })
  address?: string;

  @ApiPropertyOptional({ enum: HOST_ROLES })
  @IsOptional()
  @IsIn(HOST_ROLES as unknown as string[])
  role?: HyperVHostRole;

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
  @IsInt()
  @Min(1)
  @Max(65535)
  winrmPort?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  verifyCert?: boolean;
}

export const VM_PRESENCE_FILTERS = ['present', 'missing', 'all'] as const;
export type VmPresenceFilter = (typeof VM_PRESENCE_FILTERS)[number];

/** GET /hyperv-inventory/vms — hostId or migrationProjectId is required. */
export class ListHyperVVmsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  hostId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  migrationProjectId?: string;

  @ApiPropertyOptional({ enum: VM_PRESENCE_FILTERS, default: 'present' })
  @IsOptional()
  @IsIn(VM_PRESENCE_FILTERS as unknown as string[])
  presence?: VmPresenceFilter;
}
