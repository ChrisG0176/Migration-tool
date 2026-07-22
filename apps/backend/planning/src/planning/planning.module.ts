import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';
import { MigrationPlanEntity } from './entities/migration-plan.entity';
import { AiRecommendationEntity } from './entities/ai-recommendation.entity';

@Module({
  imports: [TypeOrmModule.forFeature([MigrationPlanEntity, AiRecommendationEntity])],
  controllers: [PlanningController],
  providers: [PlanningService],
})
export class PlanningModule {}
