import 'reflect-metadata';
import { getMetadataArgsStorage } from 'typeorm';
import { AssessmentFindingEntity } from '../src/risk-analysis/entities/assessment-finding.entity';

describe('Assessment finding schema', () => {
  it('declares nullable finding references with a PostgreSQL-compatible type', () => {
    const column = getMetadataArgsStorage().columns.find(
      (entry) => entry.target === AssessmentFindingEntity && entry.propertyName === 'ref',
    );

    expect(column?.options).toMatchObject({ type: 'varchar', nullable: true });
  });
});
