import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  IsBoolean,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WizardStepDto {
  @ApiProperty({ description: 'Step number (0-indexed)', example: 0 })
  @IsNumber()
  stepNumber!: number;

  @ApiProperty({ description: 'Step title', example: 'Download Installer' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({
    description: 'Step description',
    example: 'Download the installer from the official source',
  })
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty({
    description: 'Shell commands to execute',
    example: ['wget https://example.com/installer.exe'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  commands!: string[];

  @ApiPropertyOptional({
    description: 'Validation command or check to confirm step success',
    example: 'installer.exe --version',
  })
  @IsOptional()
  @IsString()
  validationCheck?: string;

  @ApiProperty({ description: 'Whether this step has been completed', default: false })
  @IsBoolean()
  completed!: boolean;
}

export class CreateInstallWizardDto {
  @ApiProperty({ description: 'Project ID this wizard belongs to', example: 'proj-uuid-123' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({ description: 'Name of the software being installed', example: 'Node.js' })
  @IsString()
  @IsNotEmpty()
  softwareName!: string;

  @ApiPropertyOptional({ description: 'Software version', example: '20.11.0' })
  @IsOptional()
  @IsString()
  version?: string;

  @ApiPropertyOptional({
    description: 'Target operating system',
    enum: ['windows', 'linux', 'macos', 'cross-platform'],
    default: 'windows',
  })
  @IsOptional()
  @IsString()
  @IsIn(['windows', 'linux', 'macos', 'cross-platform'])
  targetOs?: string;

  @ApiPropertyOptional({
    description: 'Installation steps',
    type: [WizardStepDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WizardStepDto)
  steps?: WizardStepDto[];
}
