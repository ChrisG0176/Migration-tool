// ProWinTech Migration Suite — dns service — feature module
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DnsController } from './dns.controller';
import { DnsService } from './dns.service';
import { DnsZoneEntity } from './entities/dns-zone.entity';
@Module({
  imports: [TypeOrmModule.forFeature([DnsZoneEntity])],
  controllers: [DnsController],
  providers: [DnsService],
})
export class DnsModule {}
