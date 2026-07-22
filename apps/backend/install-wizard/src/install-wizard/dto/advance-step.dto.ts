import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AdvanceStepDto {
  @ApiProperty({
    description: 'Whether the current step was completed successfully',
    example: true,
  })
  @IsBoolean()
  stepCompleted!: boolean;

  @ApiPropertyOptional({
    description: 'Optional notes about the step execution',
    example: 'Installation completed without errors',
  })
  @IsOptional()
  @IsString()
  notes?: string;
}
