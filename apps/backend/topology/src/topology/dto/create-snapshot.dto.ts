// ProWinTech Migration Suite — topology service — create snapshot DTO
import { IsString, IsObject, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
export class CreateSnapshotDto {
  @ApiProperty() @IsString() projectId!: string;
  @ApiProperty() @IsString() label!: string;
  @ApiProperty() @IsObject() graphData!: Record<string, unknown>;
  @ApiProperty({ required: false }) @IsOptional() @IsString() snapshotType?: string;
}
