// ProWinTech Migration Suite — migration-center — standalone server upsert DTO
//
// Deliberately has no `id`/`migrationProjectId`/`createdAt`/`updatedAt`/
// `discoveredAt` fields: identity, ownership, and audit timestamps are never
// client-writable (migrationProjectId always comes from the explicit query
// param, the rest are server-managed). Replaces the previous
// `Partial<StandaloneServerEntity>` body type, which — because it erases to
// `Object` at runtime — bypassed the global ValidationPipe's
// whitelist/forbidNonWhitelisted enforcement entirely, including for
// prototype-polluting keys like `__proto__` in the raw parsed JSON body.
import { IsString, IsOptional, IsArray, IsBoolean, IsNumber, IsObject, IsIn } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  ServerOsType, ServerDisk, ServerNetworkInterface,
  InstalledSoftware, RunningService, ScheduledTask,
  ServerCertificate, LocalUser, LocalGroup, NetworkShare,
  PrinterInfo, IisConfig, SqlInstance,
} from '@pwt-ms/types';

const OS_TYPES = ['windows', 'linux'] as const;

export class UpsertStandaloneServerDto {
  @ApiProperty() @IsString() hostname!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() fqdn?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() ipAddresses?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() macAddresses?: string[];

  @ApiPropertyOptional({ enum: OS_TYPES }) @IsOptional() @IsIn(OS_TYPES) osType?: ServerOsType;

  @ApiPropertyOptional() @IsOptional() @IsString() osName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() osVersion?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() osBuild?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() cpuModel?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() cpuCores?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() cpuLogicalProcessors?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() totalRamGb?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() totalDiskGb?: number;

  @ApiPropertyOptional() @IsOptional() @IsArray() disks?: ServerDisk[];
  @ApiPropertyOptional() @IsOptional() @IsArray() networkInterfaces?: ServerNetworkInterface[];
  @ApiPropertyOptional() @IsOptional() @IsArray() windowsRoles?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() windowsFeatures?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() installedSoftware?: InstalledSoftware[];
  @ApiPropertyOptional() @IsOptional() @IsArray() runningServices?: RunningService[];
  @ApiPropertyOptional() @IsOptional() @IsArray() scheduledTasks?: ScheduledTask[];
  @ApiPropertyOptional() @IsOptional() @IsArray() certificates?: ServerCertificate[];
  @ApiPropertyOptional() @IsOptional() @IsArray() localUsers?: LocalUser[];
  @ApiPropertyOptional() @IsOptional() @IsArray() localGroups?: LocalGroup[];
  @ApiPropertyOptional() @IsOptional() @IsArray() networkShares?: NetworkShare[];
  @ApiPropertyOptional() @IsOptional() @IsArray() printers?: PrinterInfo[];
  @ApiPropertyOptional() @IsOptional() @IsObject() iisConfig?: IisConfig;
  @ApiPropertyOptional() @IsOptional() @IsArray() sqlInstances?: SqlInstance[];

  @ApiPropertyOptional() @IsOptional() @IsString() domain?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() domainJoined?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsObject() metadata?: Record<string, unknown>;
}
