import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDefined,
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
} from 'class-validator';
import { AUDIT_EVENT_OUTCOMES, type AuditEventOutcome } from '../entities/audit-event.entity';

export class AuditActorDto {
  @IsString() @Length(1, 256) id!: string;
  @IsOptional() @IsString() @Length(0, 256) username?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(64) @IsString({ each: true }) @Length(1, 128, { each: true }) roles?: string[];
}

export class AuditTargetDto {
  @IsString() @Length(1, 64) type!: string;
  @IsOptional() @IsString() @Length(1, 256) id?: string;
}

/**
 * Body of `POST /migration-center/internal/audit-events`: an `AuditRecord` from
 * `@pwt-ms/audit` as sent by HttpAuditSink. Lengths match the `audit_events` columns.
 */
export class IngestAuditEventDto {
  @IsUUID() id!: string;
  @IsISO8601({ strict: true }) timestamp!: string;
  /** Claimed by the sender; the stored value is the HMAC-verified caller name. */
  @IsString() @Length(1, 64) service!: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => AuditActorDto) actor!: AuditActorDto;
  @IsString() @Length(1, 128) action!: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AuditTargetDto) target?: AuditTargetDto;
  @IsIn(AUDIT_EVENT_OUTCOMES as unknown as string[]) outcome!: AuditEventOutcome;
  @IsOptional() @IsString() @Length(1, 128) correlationId?: string;
  @IsObject() details!: Record<string, unknown>;
}
