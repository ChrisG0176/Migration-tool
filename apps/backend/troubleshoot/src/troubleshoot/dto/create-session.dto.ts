import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
} from 'class-validator';

export class CreateSessionDto {
  @ApiProperty({ description: 'The project this session belongs to' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({ description: 'Short title describing the issue' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({ description: 'Detailed description of the issue' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ description: 'IDs of assets related to the issue', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  assetIds?: string[];
}
