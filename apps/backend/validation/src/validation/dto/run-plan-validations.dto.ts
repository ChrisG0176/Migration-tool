import { IsIn, IsString } from 'class-validator';

export class RunPlanValidationsDto {
  @IsString() migrationProjectId!: string;
  @IsString() executionId!: string;
  @IsIn(['pre', 'post']) validationPhase!: 'pre' | 'post';
}
