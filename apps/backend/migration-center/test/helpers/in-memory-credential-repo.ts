import type { ManagedCredentialEntity } from '../../src/credentials/entities/managed-credential.entity';

type Row = ManagedCredentialEntity;
type Where = Partial<Record<keyof Row, unknown>>;

function matches(row: Row, where: Where | Where[] | undefined): boolean {
  // An array is OR (TypeORM semantics); IsNull() matches null/undefined.
  if (Array.isArray(where)) return where.some((w) => matches(row, w));
  return Object.entries(where ?? {}).every(([k, v]) => {
    const actual = (row as unknown as Record<string, unknown>)[k];
    if (v && typeof v === 'object' && (v as { _type?: string })._type === 'isNull') return actual === null || actual === undefined;
    return actual === v;
  });
}

function project(row: Row, select?: Partial<Record<keyof Row, boolean>>): Row {
  if (!select) return { ...row };
  const out: Record<string, unknown> = {};
  for (const [k, on] of Object.entries(select)) if (on) out[k] = (row as unknown as Record<string, unknown>)[k];
  return out as unknown as Row;
}

/**
 * Minimal in-memory stand-in for `Repository<ManagedCredentialEntity>` (the subset
 * CredentialsService uses). Rows are what would be in Postgres, so tests can "dump the DB".
 */
export function makeInMemoryCredentialRepo() {
  const rows = new Map<string, Row>();
  const repo = {
    rows,
    exist: jest.fn(async ({ where }: { where: Where }) => [...rows.values()].some((r) => matches(r, where))),
    create: jest.fn((v: Partial<Row>) => ({ ...v }) as Row),
    save: jest.fn(async (v: Row) => {
      if ([...rows.values()].some((r) => r.name === v.name && r.id !== v.id)) {
        throw Object.assign(new Error('duplicate key value violates unique constraint'), { driverError: { code: '23505' } });
      }
      const now = new Date('2026-11-12T10:00:00.000Z');
      const saved: Row = { ...v, createdAt: v.createdAt ?? now, updatedAt: now } as Row;
      rows.set(saved.id, saved);
      return { ...saved };
    }),
    find: jest.fn(async (opts: { select?: Partial<Record<keyof Row, boolean>>; where?: Where | Where[] } = {}) =>
      [...rows.values()].filter((r) => matches(r, opts.where)).map((r) => project(r, opts.select)),
    ),
    findOne: jest.fn(async (opts: { select?: Partial<Record<keyof Row, boolean>>; where: Where }) => {
      const row = [...rows.values()].find((r) => matches(r, opts.where));
      return row ? project(row, opts.select) : null;
    }),
    delete: jest.fn(async ({ id }: { id: string }) => {
      rows.delete(id);
      return { affected: 1 };
    }),
    update: jest.fn(async ({ id }: { id: string }, patch: Partial<Row>) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, ...patch });
      return { affected: row ? 1 : 0 };
    }),
  };
  return repo;
}
