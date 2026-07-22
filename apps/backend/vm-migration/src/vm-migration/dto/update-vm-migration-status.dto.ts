import { IsString, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateVmMigrationStatusDto {
  @ApiProperty({
    description: 'New status for the migration job',
    enum: ['planned', 'in-progress', 'complete', 'failed', 'rolled-back'],
  })
  @IsString()
  @IsIn(['planned', 'in-progress', 'complete', 'failed', 'rolled-back'])
  status!: string;
}
