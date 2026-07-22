import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsArray } from 'class-validator';

export class CreateKnownIssueDto {
  @ApiProperty({ description: 'Observable symptom of the issue' })
  @IsString()
  @IsNotEmpty()
  symptom!: string;

  @ApiProperty({ description: 'Steps or explanation for resolving the issue' })
  @IsString()
  @IsNotEmpty()
  resolution!: string;

  @ApiPropertyOptional({ description: 'Asset types this issue affects', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  affectedAssetTypes?: string[];

  @ApiPropertyOptional({ description: 'Searchable tags for this issue', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];
}
