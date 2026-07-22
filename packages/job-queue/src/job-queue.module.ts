import { Module, Global } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JobQueueService } from './job-queue.service';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [JobQueueService],
  exports: [JobQueueService],
})
export class JobQueueModule {
  constructor(private readonly configService: ConfigService) {}
}
