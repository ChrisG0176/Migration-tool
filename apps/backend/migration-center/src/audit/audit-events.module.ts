import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditEventEntity } from './entities/audit-event.entity';
import { RepositoryAuditSink } from './repository-audit.sink';
import { InternalAuditEventsController } from './internal-audit-events.controller';

/**
 * Persisted audit trail (M0-06): `audit_events` table, RepositoryAuditSink and the
 * internal ingest route for other services' HttpAuditSink.
 *
 * AppModule wires `AuditModule.forRootAsync({ imports: [AuditEventsModule],
 * inject: [RepositoryAuditSink], useFactory: (s) => [s] })`, so migration-center's own
 * AuditService writes LoggerSink + RepositoryAuditSink.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AuditEventEntity])],
  controllers: [InternalAuditEventsController],
  providers: [RepositoryAuditSink],
  exports: [RepositoryAuditSink],
})
export class AuditEventsModule {}
