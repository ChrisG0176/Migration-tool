// ProWinTech Migration Suite — topology service — create snapshot DTO
import { IsString, IsObject, IsOptional, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { SnapshotType } from '@pwt-ms/types';

const SNAPSHOT_TYPES: SnapshotType[] = ['source', 'target', 'checkpoint', 'auto'];

export class CreateSnapshotDto {
  @ApiProperty() @IsString() projectId!: string;
  @ApiProperty() @IsString() label!: string;
  @ApiProperty() @IsObject() graphData!: Record<string, unknown>;
  @ApiProperty({ required: false, enum: SNAPSHOT_TYPES }) @IsOptional() @IsIn(SNAPSHOT_TYPES) snapshotType?: SnapshotType;
}
