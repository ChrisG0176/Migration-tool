import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { PlanEventEntity } from '../src/standalone-migration/entities/plan-event.entity';

describe('Standalone plan event schema', () => {
  it('declares nullable state columns with PostgreSQL-compatible types', () => {
    const column = getMetadataArgsStorage().columns.find(
      (entry) => entry.target === PlanEventEntity && entry.propertyName === 'fromState',
    );

    expect(column?.options).toMatchObject({ type: 'varchar', nullable: true });
    const actor = getMetadataArgsStorage().columns.find(
      (entry) => entry.target === PlanEventEntity && entry.propertyName === 'actorId',
    );
    expect(actor?.options).toMatchObject({ type: 'varchar', nullable: true });
  });
});
