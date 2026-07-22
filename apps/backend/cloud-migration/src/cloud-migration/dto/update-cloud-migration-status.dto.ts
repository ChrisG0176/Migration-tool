import { IsString, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateCloudMigrationStatusDto {
  @ApiProperty({
    description: 'New status for the migration plan',
    enum: ['planned', 'in-progress', 'complete', 'failed', 'on-hold'],
  })
  @IsString()
  @IsIn(['planned', 'in-progress', 'complete', 'failed', 'on-hold'])
  status!: string;
}
