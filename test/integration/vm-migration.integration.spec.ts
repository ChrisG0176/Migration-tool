/**
 * Integration test: vm-migration service — real PostgreSQL.
 * Requires DATABASE_URL env var. Run: npm run test:integration
 */
import { DataSource, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('it_vm_migration_jobs')
class TestVmJob {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column({ default: 'pending' }) status!: string;
  @Column({ type: 'jsonb', default: '{}' }) sourceVm!: Record<string, unknown>;
  @Column({ type: 'jsonb', default: '{}' }) targetSpec!: Record<string, unknown>;
  @Column({ type: 'int', nullable: true }) estimatedDowntimeMinutes!: number | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

const DB_URL = process.env.DATABASE_URL || 'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';
let ds: DataSource;

beforeAll(async () => {
  ds = new DataSource({ type: 'postgres', url: DB_URL, entities: [TestVmJob], synchronize: true, logging: false });
  await ds.initialize();
});

afterAll(async () => {
  if (ds?.isInitialized) {
    await ds.query('DROP TABLE IF EXISTS it_vm_migration_jobs');
    await ds.destroy();
  }
});

describe('VmMigrationJob — PostgreSQL integration', () => {
  let repo: ReturnType<typeof ds.getRepository<TestVmJob>>;
  beforeEach(() => { repo = ds.getRepository(TestVmJob); });

  it('connects and initialises table', async () => {
    expect(await repo.count()).toBeGreaterThanOrEqual(0);
  });

  it('creates a VM migration job', async () => {
    const job = repo.create({
      projectId: 'int-test-proj',
      sourceVm: { hostname: 'dc01', hypervisor: 'vmware-esxi', cpuCount: 4, ramGb: 16 },
      targetSpec: { provider: 'aws', region: 'us-east-1', instanceType: 'm5.xlarge' },
    });
    const saved = await repo.save(job);
    expect(saved.id).toBeDefined();
    expect(saved.status).toBe('pending');
    expect(saved.sourceVm).toMatchObject({ hostname: 'dc01' });
  });

  it('updates job status', async () => {
    const job = await repo.save(repo.create({ projectId: 'int-test-proj', sourceVm: {}, targetSpec: {} }));
    await repo.update(job.id, { status: 'running' });
    const updated = await repo.findOneBy({ id: job.id });
    expect(updated?.status).toBe('running');
  });

  it('filters jobs by projectId', async () => {
    await repo.save(repo.create({ projectId: 'proj-a', sourceVm: {}, targetSpec: {} }));
    await repo.save(repo.create({ projectId: 'proj-b', sourceVm: {}, targetSpec: {} }));
    const projA = await repo.findBy({ projectId: 'proj-a' });
    expect(projA.every((j) => j.projectId === 'proj-a')).toBe(true);
  });

  it('stores jsonb sourceVm with all fields', async () => {
    const full = { hostname: 'srv01', hypervisor: 'hyper-v', cpuCount: 8, ramGb: 32, diskGb: 200, osType: 'Windows Server 2022' };
    const job = await repo.save(repo.create({ projectId: 'int-test-proj', sourceVm: full, targetSpec: {} }));
    const loaded = await repo.findOneBy({ id: job.id });
    expect(loaded?.sourceVm).toMatchObject(full);
  });
});