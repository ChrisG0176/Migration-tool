import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudMigrationController } from './cloud-migration.controller';
import { CloudMigrationService } from './cloud-migration.service';
import { CloudMigrationEntity } from './entities/cloud-migration.entity';

@Module({
  imports: [TypeOrmModule.forFeature([CloudMigrationEntity])],
  controllers: [CloudMigrationController],
  providers: [CloudMigrationService],
  exports: [CloudMigrationService],
})
export class CloudMigrationModule {}
