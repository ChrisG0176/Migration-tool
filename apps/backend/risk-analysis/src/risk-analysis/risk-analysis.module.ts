import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RiskAnalysisController } from './risk-analysis.controller';
import { RiskAnalysisService } from './risk-analysis.service';
import { RiskAssessmentEntity } from './entities/risk-assessment.entity';
import { AssessmentFindingEntity } from './entities/assessment-finding.entity';

@Module({
  imports: [TypeOrmModule.forFeature([RiskAssessmentEntity, AssessmentFindingEntity])],
  controllers: [RiskAnalysisController],
  providers: [RiskAnalysisService],
})
export class RiskAnalysisModule {}
