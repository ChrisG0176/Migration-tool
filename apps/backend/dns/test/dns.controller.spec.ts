import { Test, TestingModule } from '@nestjs/testing';
import { DnsController } from '../src/dns/dns.controller';
import { DnsService } from '../src/dns/dns.service';
import { DnsZoneEntity } from '../src/dns/entities/dns-zone.entity';

const mockService = {
  importZone: jest.fn(),
  listZones: jest.fn(),
  getZone: jest.fn(),
  getDiff: jest.fn(),
  scheduleTtlReduction: jest.fn(),
  checkPropagation: jest.fn(),
  cutover: jest.fn(),
  rollback: jest.fn(),
};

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

describe('DnsController', () => {
  let controller: DnsController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DnsController],
      providers: [{ provide: DnsService, useValue: mockService }],
    }).compile();
    controller = module.get<DnsController>(DnsController);
  });

  it('should be defined', () => expect(controller).toBeDefined());

  describe('health()', () => {
    it('should return status ok for dns service', () => {
      const result = controller.health();
      expect(result.status).toBe('ok');
      expect(result.service).toBe('dns');
    });
  });

  describe('importZone()', () => {
    it('should delegate to service.importZone', async () => {
      const dto = { projectId: 'proj-1', zoneName: 'example.com', provider: 'route53' as const };
      mockService.importZone.mockResolvedValue(makeZone());
      const result = await controller.importZone(dto);
      expect(mockService.importZone).toHaveBeenCalledWith(dto);
      expect(result.id).toBe('zone-1');
    });
  });

  describe('listZones()', () => {
    it('should list zones for a project', async () => {
      mockService.listZones.mockResolvedValue([makeZone()]);
      const result = await controller.listZones('proj-1');
      expect(mockService.listZones).toHaveBeenCalledWith('proj-1');
      expect(result).toHaveLength(1);
    });
  });

  describe('getZone()', () => {
    it('should return a zone by ID', async () => {
      mockService.getZone.mockResolvedValue(makeZone());
      const result = await controller.getZone('zone-1');
      expect(mockService.getZone).toHaveBeenCalledWith('zone-1');
      expect(result.id).toBe('zone-1');
    });
  });

  describe('getDiff()', () => {
    it('should return record diff for a zone', async () => {
      const diff = { added: [], removed: [], changed: [] };
      mockService.getDiff.mockResolvedValue(diff);
      const result = await controller.getDiff('zone-1');
      expect(mockService.getDiff).toHaveBeenCalledWith('zone-1');
      expect(result.added).toBeDefined();
    });
  });

  describe('scheduleTtl()', () => {
    it('should schedule TTL reduction', async () => {
      const scheduled = { status: 'scheduled', ttlReduced: 60 };
      mockService.scheduleTtlReduction.mockResolvedValue(scheduled);
      const result = await controller.scheduleTtl('zone-1', { targetTtl: 60, scheduledAt: '2026-07-01T00:00:00Z' });
      expect(mockService.scheduleTtlReduction).toHaveBeenCalledWith('zone-1', { targetTtl: 60, scheduledAt: '2026-07-01T00:00:00Z' });
      expect(result.status).toBe('scheduled');
    });
  });

  describe('checkPropagation()', () => {
    it('should check DNS propagation', async () => {
      const propagation = { results: [], propagatedCount: 0 };
      mockService.checkPropagation.mockResolvedValue(propagation);
      const result = await controller.checkPropagation('zone-1');
      expect(mockService.checkPropagation).toHaveBeenCalledWith('zone-1');
      expect(result.propagatedCount).toBe(0);
    });
  });

  describe('cutover()', () => {
    it('should execute a cutover step', async () => {
      const cutoverResult = { id: 'zone-1', step: 1, status: 'step-complete' };
      mockService.cutover.mockResolvedValue(cutoverResult);
      const result = await controller.cutover('zone-1', { step: 1 });
      expect(mockService.cutover).toHaveBeenCalledWith('zone-1', 1);
      expect(result.status).toBe('step-complete');
    });
  });

  describe('rollback()', () => {
    it('should roll back a DNS zone', async () => {
      const rollbackResult = { status: 'rolled-back' };
      mockService.rollback.mockResolvedValue(rollbackResult);
      const result = await controller.rollback('zone-1');
      expect(mockService.rollback).toHaveBeenCalledWith('zone-1');
      expect(result.status).toBe('rolled-back');
    });
  });
});
