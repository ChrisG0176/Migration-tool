import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StandaloneInventoryController } from './standalone-inventory.controller';
import { StandaloneInventoryService } from './standalone-inventory.service';
import { StandaloneServerEntity } from './entities/standalone-server.entity';

@Module({
  imports: [TypeOrmModule.forFeature([StandaloneServerEntity])],
  controllers: [StandaloneInventoryController],
  providers: [StandaloneInventoryService],
  exports: [StandaloneInventoryService],
})
export class StandaloneInventoryModule {}
