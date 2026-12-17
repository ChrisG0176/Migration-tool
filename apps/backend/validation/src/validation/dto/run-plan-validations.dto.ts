import { IsIn, IsOptional, IsString } from 'class-validator';

export class RunPlanValidationsDto {
  @IsString() migrationProjectId!: string;
  @IsString() executionId!: string;
  @IsIn(['pre', 'post']) validationPhase!: 'pre' | 'post';
  @IsOptional() @IsString() tenantId?: string;
}
