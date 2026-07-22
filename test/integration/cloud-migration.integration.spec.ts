/**
 * Integration test: cloud-migration service — real PostgreSQL.
 */
import { DataSource, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('it_cloud_migration_plans')
class TestCloudPlan {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column({ default: 'pending' }) status!: string;
  @Column({ default: 'aws' }) cloudProvider!: string;
  @Column({ default: 'lift-and-shift' }) migrationStrategy!: string;
  @Column({ type: 'jsonb', default: '[]' }) resourceGroups!: unknown[];
  @Column({ type: 'decimal', nullable: true }) estimatedMonthlyCost!: number | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

const DB_URL = process.env.DATABASE_URL || 'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';
let ds: DataSource;

beforeAll(async () => {
  ds = new DataSource({ type: 'postgres', url: DB_URL, entities: [TestCloudPlan], synchronize: true, logging: false });
  await ds.initialize();
});

afterAll(async () => {
  if (ds?.isInitialized) {
    await ds.query('DROP TABLE IF EXISTS it_cloud_migration_plans');
    await ds.destroy();
  }
});

describe('CloudMigrationPlan — PostgreSQL integration', () => {
  let repo: ReturnType<typeof ds.getRepository<TestCloudPlan>>;
  beforeEach(() => { repo = ds.getRepository(TestCloudPlan); });

  it('connects and initialises table', async () => {
    expect(await repo.count()).toBeGreaterThanOrEqual(0);
  });

  it('creates a cloud migration plan', async () => {
    const plan = await repo.save(repo.create({
      projectId: 'cloud-int-proj', cloudProvider: 'azure', migrationStrategy: 'replatform',
    }));
    expect(plan.id).toBeDefined();
    expect(plan.cloudProvider).toBe('azure');
    expect(plan.migrationStrategy).toBe('replatform');
  });

  it('stores estimated monthly cost', async () => {
    const plan = await repo.save(repo.create({
      projectId: 'cloud-int-proj', cloudProvider: 'gcp', estimatedMonthlyCost: 2450.75,
    }));
    const loaded = await repo.findOneBy({ id: plan.id });
    expect(Number(loaded?.estimatedMonthlyCost)).toBeCloseTo(2450.75, 1);
  });

  it('filters by projectId', async () => {
    await repo.save(repo.create({ projectId: 'cloud-a', cloudProvider: 'aws' }));
    await repo.save(repo.create({ projectId: 'cloud-b', cloudProvider: 'gcp' }));
    const cloudA = await repo.findBy({ projectId: 'cloud-a' });
    expect(cloudA.every((p) => p.projectId === 'cloud-a')).toBe(true);
  });
});