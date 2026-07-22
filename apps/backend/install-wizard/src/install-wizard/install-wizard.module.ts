import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InstallWizardEntity } from './entities/install-wizard.entity';
import { InstallWizardController } from './install-wizard.controller';
import { InstallWizardService } from './install-wizard.service';

@Module({
  imports: [TypeOrmModule.forFeature([InstallWizardEntity])],
  controllers: [InstallWizardController],
  providers: [InstallWizardService],
})
export class InstallWizardModule {}
