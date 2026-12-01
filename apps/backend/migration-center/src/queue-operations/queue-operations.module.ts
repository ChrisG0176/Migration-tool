import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { QueueOperationsController } from './queue-operations.controller';
import { QueueOperationsService } from './queue-operations.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'hyperv-discovery' }, { name: 'physical-discovery' }),
  ],
  controllers: [QueueOperationsController],
  providers: [QueueOperationsService],
})
export class QueueOperationsModule {}
