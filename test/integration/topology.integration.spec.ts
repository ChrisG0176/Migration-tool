/**
 * Integration test: real PostgreSQL 16 via a minimal inline entity.
 * Requires DATABASE_URL env var pointing to a running Postgres instance.
 * Run with: npm run test:integration
 */
import { DataSource, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('it_topology_snapshots')
class TestSnapshot {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column() projectId!: string;
  @Column() label!: string;
  @Column({ type: 'jsonb', default: '{}' }) graphData!: Record<string, unknown>;
  @Column({ default: 'checkpoint' }) snapshotType!: string;
  @CreateDateColumn() createdAt!: Date;
}

const DB_URL =
  process.env.DATABASE_URL ||
  'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';

let dataSource: DataSource;

beforeAll(async () => {
  dataSource = new DataSource({
    type: 'postgres',
    url: DB_URL,
    entities: [TestSnapshot],
    synchronize: true,
    logging: false,
  });
  await dataSource.initialize();
});

afterAll(async () => {
  if (dataSource?.isInitialized) {
    await dataSource.query('DROP TABLE IF EXISTS it_topology_snapshots');
    await dataSource.destroy();
  }
});

describe('TopologySnapshot – PostgreSQL integration', () => {
  let repo: ReturnType<typeof dataSource.getRepository<TestSnapshot>>;

  beforeEach(() => {
    repo = dataSource.getRepository(TestSnapshot);
  });

  it('should connect and have the test table', async () => {
    const count = await repo.count();
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it('should create a snapshot', async () => {
    const snap = repo.create({ projectId: 'proj-1', label: 'test-snap', graphData: { nodes: 5 }, snapshotType: 'checkpoint' });
    const saved = await repo.save(snap);
    expect(saved.id).toBeDefined();
    expect(saved.label).toBe('test-snap');
    expect(saved.createdAt).toBeDefined();
  });

  it('should find all snapshots', async () => {
    await repo.save(repo.create({ projectId: 'proj-1', label: 'snap-1', graphData: {}, snapshotType: 'checkpoint' }));
    await repo.save(repo.create({ projectId: 'proj-1', label: 'snap-2', graphData: {}, snapshotType: 'rollback' }));
    const all = await repo.find();
    expect(all.length).toBeGreaterThanOrEqual(2);
  });

  it('should find a snapshot by id', async () => {
    const snap = await repo.save(repo.create({ projectId: 'proj-2', label: 'find-me', graphData: { x: 1 }, snapshotType: 'checkpoint' }));
    const found = await repo.findOneBy({ id: snap.id });
    expect(found).not.toBeNull();
    expect(found!.label).toBe('find-me');
  });

  it('should update a snapshot label', async () => {
    const snap = await repo.save(repo.create({ projectId: 'proj-1', label: 'update-me', graphData: {}, snapshotType: 'checkpoint' }));
    snap.label = 'updated-label';
    const updated = await repo.save(snap);
    expect(updated.label).toBe('updated-label');
    const fetched = await repo.findOneBy({ id: snap.id });
    expect(fetched!.label).toBe('updated-label');
  });

  it('should delete a snapshot', async () => {
    const snap = await repo.save(repo.create({ projectId: 'proj-1', label: 'delete-me', graphData: {}, snapshotType: 'checkpoint' }));
    await repo.delete(snap.id);
    const gone = await repo.findOneBy({ id: snap.id });
    expect(gone).toBeNull();
  });

  it('should persist JSONB data correctly', async () => {
    const graph = { nodes: [{ id: 'n1', type: 'server', ip: '10.0.0.1' }], edges: [{ from: 'n1', to: 'n2' }] };
    const snap = await repo.save(repo.create({ projectId: 'proj-3', label: 'jsonb-test', graphData: graph, snapshotType: 'checkpoint' }));
    const fetched = await repo.findOneBy({ id: snap.id });
    expect(fetched!.graphData).toEqual(graph);
  });

  it('should handle null graphData defaulting to empty object', async () => {
    const snap = repo.create({ projectId: 'proj-1', label: 'default-data', snapshotType: 'checkpoint' });
    const saved = await repo.save(snap);
    expect(saved.graphData).toBeDefined();
  });
});
