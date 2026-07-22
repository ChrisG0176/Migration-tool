import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VmMigrationEntity } from './entities/vm-migration.entity';
import { VmMigrationController } from './vm-migration.controller';
import { VmMigrationService } from './vm-migration.service';

@Module({
  imports: [TypeOrmModule.forFeature([VmMigrationEntity])],
  controllers: [VmMigrationController],
  providers: [VmMigrationService],
})
export class VmMigrationModule {}
