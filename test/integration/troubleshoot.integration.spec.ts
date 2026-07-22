/**
 * Integration test: troubleshoot service — real PostgreSQL.
 */
import { DataSource, Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('it_troubleshoot_sessions')
class TestSession {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Index() @Column() projectId!: string;
  @Column() title!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ type: 'jsonb', default: '[]' }) messages!: Record<string, unknown>[];
  @Column({ type: 'text', nullable: true }) resolution!: string | null;
  @Column({ default: 'open' }) status!: string;
  @CreateDateColumn() createdAt!: Date;
  @UpdateDateColumn() updatedAt!: Date;
}

const DB_URL = process.env.DATABASE_URL || 'postgresql://pwt-migration:pwt-migration_dev@localhost:5432/pwt-migration_test';
let ds: DataSource;

beforeAll(async () => {
  ds = new DataSource({ type: 'postgres', url: DB_URL, entities: [TestSession], synchronize: true, logging: false });
  await ds.initialize();
});

afterAll(async () => {
  if (ds?.isInitialized) {
    await ds.query('DROP TABLE IF EXISTS it_troubleshoot_sessions');
    await ds.destroy();
  }
});

describe('TroubleshootSession — PostgreSQL integration', () => {
  let repo: ReturnType<typeof ds.getRepository<TestSession>>;
  beforeEach(() => { repo = ds.getRepository(TestSession); });

  it('connects and initialises table', async () => {
    expect(await repo.count()).toBeGreaterThanOrEqual(0);
  });

  it('creates a session', async () => {
    const session = await repo.save(repo.create({
      projectId: 'ts-int-proj', title: 'DNS failure', description: 'Internal DNS not resolving',
    }));
    expect(session.id).toBeDefined();
    expect(session.status).toBe('open');
    expect(session.messages).toEqual([]);
  });

  it('appends messages as jsonb', async () => {
    const session = await repo.save(repo.create({ projectId: 'ts-int-proj', title: 'Test' }));
    const msg = { role: 'user', content: 'DNS lookup fails', timestamp: new Date().toISOString() };
    await repo.update(session.id, { messages: [msg] });
    const loaded = await repo.findOneBy({ id: session.id });
    expect(loaded?.messages).toHaveLength(1);
    expect(loaded?.messages[0]).toMatchObject({ role: 'user', content: 'DNS lookup fails' });
  });

  it('resolves a session', async () => {
    const session = await repo.save(repo.create({ projectId: 'ts-int-proj', title: 'LDAP issue' }));
    await repo.update(session.id, { status: 'resolved', resolution: 'Restarted LDAP service' });
    const resolved = await repo.findOneBy({ id: session.id });
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.resolution).toBe('Restarted LDAP service');
  });

  it('filters sessions by projectId', async () => {
    await repo.save(repo.create({ projectId: 'ts-alpha', title: 'Issue A' }));
    await repo.save(repo.create({ projectId: 'ts-beta', title: 'Issue B' }));
    const alpha = await repo.findBy({ projectId: 'ts-alpha' });
    expect(alpha.every((s) => s.projectId === 'ts-alpha')).toBe(true);
  });
});