// ProWinTech Migration Suite — topology service — export diagram DTO
import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ExportDiagramDto {
  @ApiProperty() @IsString() snapshotId!: string;
  @ApiProperty() @IsString() format!: string;
}
