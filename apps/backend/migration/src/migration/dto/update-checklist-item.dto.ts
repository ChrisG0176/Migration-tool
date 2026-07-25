// ProWinTech Migration Suite — migration service — update checklist item DTO
//
// Deliberately has no `completedBy` field: who completed the item is derived
// from the caller's own authenticated identity (see MigrationController),
// never trusted from the request body.
import { IsIn, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const CHECKLIST_STATUSES = ['pending', 'pass', 'fail', 'skip'] as const;
type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export class UpdateChecklistItemDto {
  @ApiProperty({ enum: CHECKLIST_STATUSES })
  @IsIn(CHECKLIST_STATUSES)
  status!: ChecklistStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}
