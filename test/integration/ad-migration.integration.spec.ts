/**
 * Integration test: ad-migration service — real PostgreSQL.
 */
import { DataSource, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('it_ad_migration_jobs')
class TestAdJob {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column({ default: 'pending' }) status!: string;
  @Column({ type: 'text', nullable: true }) sourceOu!: string | null;
  @Column({ type: 'text', nullable: true }) targetDomain!: string | null;
  @Column({ type: 'int', nullable: true }) usersCount!: number | null;
  @Column({ type: 'int', nullable: true }) groupsCount!: number | null;
  @Column({ type: 'int', nullable: true }) computersCount!: number | null;
  @Column({ type: 'int', nullable: true }) gpoPoliciesCount!: number | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

const DB_URL = process.env.DATABASE_URL || 'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';
let ds: DataSource;

beforeAll(async () => {
  ds = new DataSource({ type: 'postgres', url: DB_URL, entities: [TestAdJob], synchronize: true, logging: false });
  await ds.initialize();
});

afterAll(async () => {
  if (ds?.isInitialized) {
    await ds.query('DROP TABLE IF EXISTS it_ad_migration_jobs');
    await ds.destroy();
  }
});

describe('AdMigrationJob — PostgreSQL integration', () => {
  let repo: ReturnType<typeof ds.getRepository<TestAdJob>>;
  beforeEach(() => { repo = ds.getRepository(TestAdJob); });

  it('connects and initialises table', async () => {
    expect(await repo.count()).toBeGreaterThanOrEqual(0);
  });

  it('creates an AD migration job', async () => {
    const job = await repo.save(repo.create({
      projectId: 'ad-int-proj',
      sourceOu: 'OU=Users,DC=corp,DC=local',
      targetDomain: 'newcorp.local',
    }));
    expect(job.id).toBeDefined();
    expect(job.status).toBe('pending');
    expect(job.sourceOu).toBe('OU=Users,DC=corp,DC=local');
  });

  it('updates LDAP scan counts', async () => {
    const job = await repo.save(repo.create({ projectId: 'ad-int-proj' }));
    await repo.update(job.id, { usersCount: 152, groupsCount: 23, computersCount: 89, gpoPoliciesCount: 12 });
    const updated = await repo.findOneBy({ id: job.id });
    expect(updated?.usersCount).toBe(152);
    expect(updated?.groupsCount).toBe(23);
  });

  it('status lifecycle: pending → running → completed', async () => {
    const job = await repo.save(repo.create({ projectId: 'ad-int-proj' }));
    await repo.update(job.id, { status: 'running' });
    await repo.update(job.id, { status: 'completed' });
    const final = await repo.findOneBy({ id: job.id });
    expect(final?.status).toBe('completed');
  });
});