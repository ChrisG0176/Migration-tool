import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsNumber,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SourceVmDto {
  @ApiProperty({ description: 'Hostname of the source virtual machine' })
  @IsString()
  @IsNotEmpty()
  hostname!: string;

  @ApiProperty({
    description: 'Hypervisor type',
    enum: ['vmware', 'hyperv', 'kvm', 'other'],
  })
  @IsIn(['vmware', 'hyperv', 'kvm', 'other'])
  hypervisor!: 'vmware' | 'hyperv' | 'kvm' | 'other';

  @ApiProperty({ description: 'Number of vCPUs' })
  @IsNumber()
  cpuCount!: number;

  @ApiProperty({ description: 'RAM in gigabytes' })
  @IsNumber()
  ramGb!: number;

  @ApiProperty({ description: 'Disk size in gigabytes' })
  @IsNumber()
  diskGb!: number;

  @ApiProperty({ description: 'Operating system type (e.g. Windows Server 2019)' })
  @IsString()
  @IsNotEmpty()
  osType!: string;
}

export class TargetSpecDto {
  @ApiProperty({
    description: 'Target cloud or bare-metal provider',
    enum: ['aws', 'azure', 'gcp', 'bare-metal'],
  })
  @IsIn(['aws', 'azure', 'gcp', 'bare-metal'])
  provider!: 'aws' | 'azure' | 'gcp' | 'bare-metal';

  @ApiPropertyOptional({ description: 'Target region (e.g. us-east-1)' })
  @IsOptional()
  @IsString()
  region?: string;

  @ApiPropertyOptional({ description: 'Target instance type (e.g. m5.xlarge)' })
  @IsOptional()
  @IsString()
  instanceType?: string;
}

export class CreateVmMigrationDto {
  @ApiProperty({ description: 'Project ID this migration belongs to' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({ type: SourceVmDto, description: 'Source VM specifications' })
  @ValidateNested()
  @Type(() => SourceVmDto)
  sourceVm!: SourceVmDto;

  @ApiProperty({ type: TargetSpecDto, description: 'Target environment specification' })
  @ValidateNested()
  @Type(() => TargetSpecDto)
  targetSpec!: TargetSpecDto;

  @ApiPropertyOptional({ description: 'Estimated downtime in minutes' })
  @IsNumber()
  @IsOptional()
  estimatedDowntimeMinutes?: number;

  @ApiPropertyOptional({ description: 'Additional notes for this migration job' })
  @IsString()
  @IsOptional()
  notes?: string;
}
