import { IsString, IsNotEmpty, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateAdMigrationStatusDto {
  @ApiProperty({ enum: ['planned', 'in-progress', 'complete', 'failed', 'rolled-back'] })
  @IsString()
  @IsNotEmpty()
  @IsIn(['planned', 'in-progress', 'complete', 'failed', 'rolled-back'])
  status!: string;
}
