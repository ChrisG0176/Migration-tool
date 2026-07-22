import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsOptional,
  IsObject,
} from 'class-validator';

export const REPORT_TYPES = [
  'executive-summary',
  'technical-detail',
  'risk-assessment',
  'wave-report',
  'handoff',
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_FORMATS = ['markdown', 'docx', 'pdf'] as const;

export type ReportFormat = (typeof REPORT_FORMATS)[number];

export class CreateReportDto {
  @ApiProperty({ description: 'Project ID this report belongs to' })
  @IsString()
  @IsNotEmpty()
  projectId!: string;

  @ApiProperty({
    description: 'Report type',
    enum: REPORT_TYPES,
  })
  @IsString()
  @IsIn(REPORT_TYPES)
  reportType!: ReportType;

  @ApiProperty({ description: 'Report title' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({
    description: 'Report content (markdown/docx/pdf). If omitted, a stub is generated.',
  })
  @IsString()
  @IsOptional()
  content?: string;

  @ApiPropertyOptional({
    description: 'Output format',
    enum: REPORT_FORMATS,
    default: 'markdown',
  })
  @IsString()
  @IsIn(REPORT_FORMATS)
  @IsOptional()
  format?: ReportFormat;

  @ApiPropertyOptional({
    description: 'Arbitrary metadata key/value pairs',
    type: Object,
  })
  @IsObject()
  @IsOptional()
  metadata?: Record<string, unknown>;
}
