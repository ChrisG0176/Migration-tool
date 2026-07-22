import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsArray,
  IsOptional,
  IsNumber,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCloudMigrationDto {
  @ApiProperty({ description: 'The project this migration belongs to' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({
    description: 'Target cloud provider',
    enum: ['aws', 'azure', 'gcp'],
  })
  @IsString()
  @IsIn(['aws', 'azure', 'gcp'])
  cloudProvider!: string;

  @ApiProperty({
    description: 'Migration strategy',
    enum: ['lift-and-shift', 'replatform', 'refactor'],
    default: 'lift-and-shift',
  })
  @IsString()
  @IsIn(['lift-and-shift', 'replatform', 'refactor'])
  migrationStrategy!: string;

  @ApiPropertyOptional({
    description: 'List of resource group identifiers to migrate',
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  resourceGroups?: string[];

  @ApiPropertyOptional({
    description: 'Estimated monthly cost in USD',
    example: 1200.5,
  })
  @IsNumber()
  @IsOptional()
  estimatedMonthlyCost?: number;

  @ApiPropertyOptional({
    description: 'Additional notes or context for this migration plan',
  })
  @IsString()
  @IsOptional()
  notes?: string;
}
