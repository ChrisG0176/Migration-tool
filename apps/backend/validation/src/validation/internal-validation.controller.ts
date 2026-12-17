import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InternalRoute } from '@pwt-ms/internal-auth';
import { ValidationService, type ValidationRunResult } from './validation.service';
import { RunPlanValidationsDto } from './dto/run-plan-validations.dto';

@ApiExcludeController()
@InternalRoute()
@Controller('internal/validation')
export class InternalValidationController {
  constructor(private readonly service: ValidationService) {}

  @Post('plans/:migrationPlanId/run')
  runPlan(
    @Param('migrationPlanId') migrationPlanId: string,
    @Body() dto: RunPlanValidationsDto,
  ): Promise<ValidationRunResult> {
    return this.service.runPlanSuite(dto.migrationProjectId, migrationPlanId, dto.validationPhase, dto.executionId, dto.tenantId);
  }
}
