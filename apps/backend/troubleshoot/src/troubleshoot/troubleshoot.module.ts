import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TroubleshootSessionEntity } from './entities/troubleshoot-session.entity';
import { KnownIssueEntity } from './entities/known-issue.entity';
import { TroubleshootController } from './troubleshoot.controller';
import { TroubleshootService } from './troubleshoot.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([TroubleshootSessionEntity, KnownIssueEntity]),
  ],
  controllers: [TroubleshootController],
  providers: [TroubleshootService],
  exports: [TroubleshootService],
})
export class TroubleshootModule {}
