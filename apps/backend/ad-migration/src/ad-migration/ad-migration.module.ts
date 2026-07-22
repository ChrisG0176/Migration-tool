import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdMigrationEntity } from './entities/ad-migration.entity';
import { AdMigrationController } from './ad-migration.controller';
import { AdMigrationService } from './ad-migration.service';

@Module({
  imports: [TypeOrmModule.forFeature([AdMigrationEntity])],
  controllers: [AdMigrationController],
  providers: [AdMigrationService],
})
export class AdMigrationModule {}
