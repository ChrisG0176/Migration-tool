import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { PlanEventEntity } from '../src/hyperv-migration/entities/plan-event.entity';

describe('Hyper-V plan event schema', () => {
  it('declares nullable state columns with PostgreSQL-compatible types', () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (entry) => entry.target === PlanEventEntity && entry.propertyName === 'fromState',
    );

    expect(columns[0]?.options).toMatchObject({ type: 'varchar', nullable: true });
    const actor = getMetadataArgsStorage().columns.find(
      (entry) => entry.target === PlanEventEntity && entry.propertyName === 'actorId',
    );
    expect(actor?.options).toMatchObject({ type: 'varchar', nullable: true });
  });
});
