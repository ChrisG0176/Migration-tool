import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { StandaloneInventoryService } from '../src/standalone-inventory/standalone-inventory.service';
import { StandaloneServerEntity } from '../src/standalone-inventory/entities/standalone-server.entity';

const makeRepo = () => ({
  create: jest.fn((v) => v),
  save: jest.fn((v) => Promise.resolve({ ...v, id: v.id ?? 'srv-new' })),
  find: jest.fn(),
  findOne: jest.fn(),
  delete: jest.fn(),
});

const makeServer = (overrides: Partial<StandaloneServerEntity> = {}): StandaloneServerEntity =>
  ({
    id: 'srv-1',
    migrationProjectId: 'proj-1',
    hostname: 'web-01',
    osType: 'windows',
    domainJoined: true,
    cpuCores: 4,
    totalRamGb: 16 as any,
    totalDiskGb: 500 as any,
    windowsRoles: ['IIS', 'DNS'],
    discoveredAt: new Date(),
    ...overrides,
  } as StandaloneServerEntity);

describe('StandaloneInventoryService', () => {
  let service: StandaloneInventoryService;
  let repo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    repo = makeRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StandaloneInventoryService,
        { provide: getRepositoryToken(StandaloneServerEntity), useValue: repo },
      ],
    }).compile();
    service = module.get<StandaloneInventoryService>(StandaloneInventoryService);
    jest.clearAllMocks();
  });

  describe('upsert()', () => {
    it('creates a new server when none exists', async () => {
      repo.findOne.mockResolvedValue(null);
      repo.save.mockImplementation((v) => Promise.resolve({ ...v, id: 'srv-new' }));

      const result = await service.upsert('proj-1', { hostname: 'web-01', osType: 'windows' });

      expect(repo.findOne).toHaveBeenCalledWith({ where: { migrationProjectId: 'proj-1', hostname: 'web-01' } });
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'web-01', migrationProjectId: 'proj-1' }));
      expect(repo.save).toHaveBeenCalled();
      expect(result.id).toBe('srv-new');
    });

    it('updates existing server when found', async () => {
      const existing = makeServer({ hostname: 'web-01', osType: 'windows' });
      repo.findOne.mockResolvedValue(existing);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      const result = await service.upsert('proj-1', { hostname: 'web-01', osType: 'linux' });

      expect(repo.create).not.toHaveBeenCalled();
      expect(result.osType).toBe('linux');
    });

    it('does not let the request body overwrite id or migrationProjectId on an update, even if such keys reach the method (mass-assignment protection)', async () => {
      // UpsertStandaloneServerDto has no id/migrationProjectId fields, so the
      // global ValidationPipe already strips these before this method runs
      // in production. This test simulates a caller that somehow bypasses
      // that (e.g. a direct internal call) to prove the second, independent
      // layer of defense: the method only ever copies the explicit,
      // known-safe fields below onto the entity — it never blanket-copies
      // `data`, so id/migrationProjectId can't leak through regardless.
      const existing = makeServer({ id: 'srv-1', migrationProjectId: 'proj-1', hostname: 'web-01' });
      repo.findOne.mockResolvedValue(existing);
      repo.save.mockImplementation((v) => Promise.resolve(v));

      const result = await service.upsert('proj-1', {
        hostname: 'web-01',
        id: 'attacker-controlled-id',
        migrationProjectId: 'someone-elses-project',
      } as any);

      expect(result.id).toBe('srv-1');
      expect(result.migrationProjectId).toBe('proj-1');
    });

    it('always uses the explicit migrationProjectId parameter on create, ignoring any migrationProjectId in the body', async () => {
      repo.findOne.mockResolvedValue(null);
      repo.save.mockImplementation((v) => Promise.resolve({ ...v, id: 'srv-new' }));

      await service.upsert('proj-1', {
        hostname: 'web-02',
        migrationProjectId: 'someone-elses-project',
      } as any);

      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ migrationProjectId: 'proj-1' }));
      expect(repo.create).not.toHaveBeenCalledWith(expect.objectContaining({ migrationProjectId: 'someone-elses-project' }));
    });
  });

  describe('getServers()', () => {
    it('returns all servers without osType filter', async () => {
      const servers = [makeServer()];
      repo.find.mockResolvedValue(servers);

      const result = await service.getServers('proj-1');

      expect(repo.find).toHaveBeenCalledWith({ where: { migrationProjectId: 'proj-1' }, order: { hostname: 'ASC' } });
      expect(result).toBe(servers);
    });

    it('returns servers filtered by osType when provided', async () => {
      repo.find.mockResolvedValue([]);
      await service.getServers('proj-1', 'linux');
      expect(repo.find).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1', osType: 'linux' },
        order: { hostname: 'ASC' },
      });
    });
  });

  describe('getServer()', () => {
    it('returns server when found', async () => {
      const server = makeServer();
      repo.findOne.mockResolvedValue(server);
      expect(await service.getServer('srv-1')).toBe(server);
      expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'srv-1' } });
    });

    it('throws NotFoundException when not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getServer('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteServer()', () => {
    it('calls repo.delete with the id', async () => {
      repo.delete.mockResolvedValue({ affected: 1 });
      await service.deleteServer('srv-1');
      expect(repo.delete).toHaveBeenCalledWith('srv-1');
    });
  });

  describe('getInventorySummary()', () => {
    it('returns correct summary counts for mixed inventory', async () => {
      const servers = [
        makeServer({ osType: 'windows', domainJoined: true, cpuCores: 4, totalRamGb: 16 as any, totalDiskGb: 500 as any, windowsRoles: ['IIS', 'DNS'] }),
        makeServer({ id: 'srv-2', osType: 'linux', domainJoined: false, cpuCores: 2, totalRamGb: 8 as any, totalDiskGb: 200 as any, windowsRoles: undefined }),
        makeServer({ id: 'srv-3', osType: 'windows', domainJoined: true, cpuCores: 8, totalRamGb: 32 as any, totalDiskGb: 1000 as any, windowsRoles: ['IIS', 'DHCP'] }),
      ];
      repo.find.mockResolvedValue(servers);

      const summary = await service.getInventorySummary('proj-1');

      expect(summary.total).toBe(3);
      expect(summary.windows).toBe(2);
      expect(summary.linux).toBe(1);
      expect(summary.domainJoined).toBe(2);
      expect(summary.totalCpuCores).toBe(14);
      expect(summary.totalRamGb).toBe(56);
      expect(summary.totalDiskGb).toBe(1700);
      expect(summary.topRoles).toContain('IIS');
    });

    it('returns empty summary for empty inventory', async () => {
      repo.find.mockResolvedValue([]);
      const summary = await service.getInventorySummary('proj-1');
      expect(summary.total).toBe(0);
      expect(summary.topRoles).toEqual([]);
      expect(summary.totalCpuCores).toBe(0);
    });
  });
});
