// ProWinTech Migration Suite — dns service — unit tests
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { DnsService } from '../src/dns/dns.service';
import { DnsZoneEntity } from '../src/dns/entities/dns-zone.entity';

const makeRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
});

const makeZone = (overrides: Partial<DnsZoneEntity> = {}): DnsZoneEntity =>
  ({
    id: 'zone-1',
    projectId: 'proj-1',
    zoneName: 'example.com',
    provider: 'route53',
    status: 'imported',
    sourceRecords: [],
    targetRecords: [],
    ...overrides,
  } as unknown as DnsZoneEntity);

describe('DnsService', () => {
  let service: DnsService;
  let repo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    repo = makeRepo();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DnsService,
        { provide: getRepositoryToken(DnsZoneEntity), useValue: repo },
      ],
    }).compile();
    service = module.get<DnsService>(DnsService);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('importZone()', () => {
    it('should create and save a zone', async () => {
      const dto = { projectId: 'proj-1', zoneName: 'example.com', provider: 'route53' as const };
      const zone = makeZone();
      repo.create.mockReturnValue(zone);
      repo.save.mockResolvedValue(zone);
      const result = await service.importZone(dto);
      expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj-1', zoneName: 'example.com' }));
      expect(repo.save).toHaveBeenCalledWith(zone);
      expect(result.id).toBe('zone-1');
    });
  });

  describe('listZones()', () => {
    it('should return zones for a project', async () => {
      repo.find.mockResolvedValue([makeZone()]);
      const result = await service.listZones('proj-1');
      expect(repo.find).toHaveBeenCalledWith({ where: { projectId: 'proj-1' } });
      expect(result).toHaveLength(1);
    });
  });

  describe('getZone()', () => {
    it('should return zone when found', async () => {
      repo.findOne.mockResolvedValue(makeZone());
      const result = await service.getZone('zone-1');
      expect(result.id).toBe('zone-1');
    });

    it('should throw NotFoundException when not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getZone('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getDiff()', () => {
    it('should compute added/removed/changed records', async () => {
      const zone = makeZone({
        sourceRecords: [
          { name: 'www', type: 'A', value: '1.2.3.4', ttl: 300 },
          { name: 'mail', type: 'MX', value: '5.6.7.8', ttl: 300 },
        ] as any,
        targetRecords: [
          { name: 'www', type: 'A', value: '9.9.9.9', ttl: 300 },
          { name: 'new', type: 'CNAME', value: 'other.example.com', ttl: 300 },
        ] as any,
      });
      repo.findOne.mockResolvedValue(zone);
      const diff = await service.getDiff('zone-1');
      expect(diff.added).toHaveLength(1);
      expect(diff.added[0].name).toBe('new');
      expect(diff.removed).toHaveLength(1);
      expect(diff.removed[0].name).toBe('mail');
      expect(diff.changed).toHaveLength(1);
      expect(diff.changed[0].before.value).toBe('1.2.3.4');
      expect(diff.changed[0].after.value).toBe('9.9.9.9');
    });

    it('should return empty diff when source and target match', async () => {
      const zone = makeZone({
        sourceRecords: [{ name: 'www', type: 'A', value: '1.2.3.4', ttl: 300 }] as any,
        targetRecords: [{ name: 'www', type: 'A', value: '1.2.3.4', ttl: 300 }] as any,
      });
      repo.findOne.mockResolvedValue(zone);
      const diff = await service.getDiff('zone-1');
      expect(diff.added).toHaveLength(0);
      expect(diff.removed).toHaveLength(0);
      expect(diff.changed).toHaveLength(0);
    });
  });

  describe('scheduleTtlReduction()', () => {
    it('should update ttlReduced and return scheduled status', async () => {
      repo.findOne.mockResolvedValue(makeZone());
      repo.update.mockResolvedValue({});
      const result = await service.scheduleTtlReduction('zone-1', { targetTtl: 60, scheduledAt: '2026-07-01T00:00:00Z' });
      expect(repo.update).toHaveBeenCalledWith('zone-1', { ttlReduced: 60 });
      expect(result.status).toBe('scheduled');
      expect(result.ttlReduced).toBe(60);
    });
  });

  describe('checkPropagation()', () => {
    it('should return propagation results for known resolvers', async () => {
      repo.findOne.mockResolvedValue(makeZone());
      const result = await service.checkPropagation('zone-1');
      expect(result.results.length).toBeGreaterThanOrEqual(5);
      expect(result.propagatedCount).toBe(0);
      expect(result.results[0]).toHaveProperty('resolver');
      expect(result.results[0]).toHaveProperty('latencyMs');
    });
  });

  describe('cutover()', () => {
    it('should return step-complete status', async () => {
      const result = await service.cutover('zone-1', 2);
      expect(result.id).toBe('zone-1');
      expect(result.step).toBe(2);
      expect(result.status).toBe('step-complete');
    });
  });

  describe('rollback()', () => {
    it('should restore targetRecords to sourceRecords', async () => {
      const zone = makeZone({
        sourceRecords: [{ name: 'www', type: 'A', value: '1.2.3.4', ttl: 300 }] as any,
      });
      repo.findOne.mockResolvedValue(zone);
      repo.update.mockResolvedValue({});
      const result = await service.rollback('zone-1');
      expect(repo.update).toHaveBeenCalledWith('zone-1', expect.objectContaining({ status: 'rolled-back' }));
      expect(result.status).toBe('rolled-back');
    });
  });
});