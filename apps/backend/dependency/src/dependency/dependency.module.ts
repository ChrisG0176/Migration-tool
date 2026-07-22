import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DependencyController } from './dependency.controller';
import { DependencyService } from './dependency.service';
import { DependencyGraphEntity } from './entities/dependency-graph.entity';

@Module({
  imports: [TypeOrmModule.forFeature([DependencyGraphEntity])],
  controllers: [DependencyController],
  providers: [DependencyService],
})
export class DependencyModule {}
