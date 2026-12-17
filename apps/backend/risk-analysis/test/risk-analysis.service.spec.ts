// ProWinTech Migration Suite — risk-analysis service — unit tests
jest.mock('@pwt-ms/ai-adapters', () => ({
  AiAdapterFactory: { create: jest.fn() },
}));

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { AiAdapterFactory } from '@pwt-ms/ai-adapters';
import { RiskAnalysisService } from '../src/risk-analysis/risk-analysis.service';
import { RiskAssessmentEntity } from '../src/risk-analysis/entities/risk-assessment.entity';
import { AssessmentFindingEntity } from '../src/risk-analysis/entities/assessment-finding.entity';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { ubuntu2204, windowsServer2022 } from '../../../../packages/assessment-rules/test/rules/helpers';

const mockRepo = {
  create: jest.fn((v: unknown) => v),
  save: jest.fn((v: unknown) => Promise.resolve({ ...(v as object), id: 'risk-1', createdAt: new Date() })),
  find: jest.fn(() => Promise.resolve([])),
  findOne: jest.fn(() => Promise.resolve(null)),
};
const mockFindingsRepo = { save: jest.fn((value: unknown) => Promise.resolve(value)) };
const mockInternalClient = { get: jest.fn() };

const mockConfig = {
  get: jest.fn((key: string) => {
    if (key === 'PWT_MS_AI_PROVIDER') return 'claude';
    if (key === 'PWT_MS_AI_API_KEY') return 'test-key';
    return undefined;
  }),
};

describe('RiskAnalysisService', () => {
  let service: RiskAnalysisService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RiskAnalysisService,
        { provide: getRepositoryToken(RiskAssessmentEntity), useValue: mockRepo },
        { provide: getRepositoryToken(AssessmentFindingEntity), useValue: mockFindingsRepo },
        { provide: ConfigService, useValue: mockConfig },
        { provide: InternalServiceClient, useValue: mockInternalClient },
      ],
    }).compile();
    service = module.get<RiskAnalysisService>(RiskAnalysisService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('persists exact inventory findings, including rule evidence', async () => {
    mockInternalClient.get
      .mockResolvedValueOnce({ server: { inventory: windowsServer2022() } })
      .mockResolvedValueOnce({
        host: {
          hostname: 'hv01', cpuLogicalProcessors: 128, totalRamGb: 512, freeRamGb: 512,
          storagePools: [{ name: 'data', path: 'D:\\VMs', type: 'Local', totalGb: 2000, freeGb: 1200 }],
        },
        switches: [],
      });

    await service.assessFromInventory('proj-1', {
      sourceServerId: 'source-1', targetHostId: 'host-1', targetStoragePath: 'D:\\VMs', requestedVcpu: 256,
    });

    const rows = mockFindingsRepo.save.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'target.cpu.capacity', result: 'fail', severity: 'blocker' }),
    ]));
    expect(rows.find((row) => row.ruleId === 'target.cpu.capacity')?.evidence).toEqual(
      expect.objectContaining({ requiredVcpu: 256, targetLogicalProcessors: 128 }),
    );
  });

  it('persists storage capacity evidence including the default growth headroom', async () => {
    mockInternalClient.get
      .mockResolvedValueOnce({ server: { inventory: windowsServer2022() } })
      .mockResolvedValueOnce({
        host: {
          hostname: 'hv01', cpuLogicalProcessors: 128, totalRamGb: 512, freeRamGb: 512,
          storagePools: [{ name: 'data', path: 'D:\\VMs', type: 'Local', totalGb: 2000, freeGb: 1000 }],
        },
        switches: [],
      });

    await service.assessFromInventory('proj-1', {
      sourceServerId: 'source-1', targetHostId: 'host-1', targetStoragePath: 'D:\\VMs',
    });

    const rows = mockFindingsRepo.save.mock.calls[0][0] as Array<Record<string, any>>;
    const storage = rows.find((row) => row.ruleId === 'target.storage.capacity');
    expect(storage?.evidence).toEqual(expect.objectContaining({
      rawRequiredDiskGb: 980,
      storageGrowthHeadroomPercent: 20,
      requiredDiskGbWithHeadroom: 1176,
      targetFreeGb: 1000,
    }));
    expect(storage?.result).toBe('fail');
  });

  it('propagates an explicit target guest matrix from the internal inventory snapshot', async () => {
    mockInternalClient.get
      .mockResolvedValueOnce({ server: { inventory: ubuntu2204() } })
      .mockResolvedValueOnce({
        host: {
          hostname: 'hv01', cpuLogicalProcessors: 128, totalRamGb: 512, freeRamGb: 512,
          capabilities: {
            liveMigrationEnabled: true, liveMigrationAuthType: 'Kerberos', maxSimultaneousLiveMigrations: 2,
            useAnyNetworkForMigration: false, migrationNetworks: [], supportedVmConfigVersions: ['10.0'],
            defaultVmConfigVersion: '10.0', defaultVirtualMachinePath: null, defaultVirtualHardDiskPath: null,
            supportedGuestOs: [{ family: 'linux', distributionIds: ['ubuntu'] }],
          },
        },
        switches: [],
      });

    await service.assessFromInventory('proj-1', { sourceServerId: 'source-1', targetHostId: 'host-1' });

    const rows = mockFindingsRepo.save.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(rows.some((row) => row.ruleId === 'target.guest.capability')).toBe(false);
  });

  it('persists source-side findings together with target preflight findings', async () => {
    mockInternalClient.get
      .mockResolvedValueOnce({ server: { inventory: windowsServer2022({
        os: {
          ...windowsServer2022().os,
          name: 'Microsoft Windows Server 2008 R2 Standard',
          version: '6.1.7601',
        },
      }) } })
      .mockResolvedValueOnce({
        host: { hostname: 'hv01', cpuLogicalProcessors: 128, totalRamGb: 512, freeRamGb: 512 },
        switches: [],
      });

    await service.assessFromInventory('proj-1', { sourceServerId: 'source-1', targetHostId: 'host-1' });

    const rows = mockFindingsRepo.save.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'physical.os.supported', result: 'fail', severity: 'blocker' }),
      expect.objectContaining({ ruleId: 'target.storage.capacity', result: 'unknown' }),
    ]));
  });

  describe('scoreToLevel — private method accessed via cast', () => {
    it('maps 0-39 to low', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      expect(svc.scoreToLevel(0)).toBe('low');
      expect(svc.scoreToLevel(39)).toBe('low');
    });

    it('maps 40-59 to medium', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      expect(svc.scoreToLevel(40)).toBe('medium');
      expect(svc.scoreToLevel(59)).toBe('medium');
    });

    it('maps 60-79 to high', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      expect(svc.scoreToLevel(60)).toBe('high');
      expect(svc.scoreToLevel(79)).toBe('high');
    });

    it('maps 80+ to critical', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      expect(svc.scoreToLevel(80)).toBe('critical');
      expect(svc.scoreToLevel(100)).toBe('critical');
    });
  });

  describe('extractScoreFromMarkdown — private method', () => {
    it('extracts explicit score from markdown', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      const md = '## Risk Assessment\nOverall Risk Score: 72\nSome details...';
      expect(svc.extractScoreFromMarkdown(md)).toBe(72);
    });

    it('falls back to keyword matching when no explicit score', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      expect(svc.extractScoreFromMarkdown('This migration has CRITICAL risks')).toBe(85);
      expect(svc.extractScoreFromMarkdown('This migration has HIGH complexity')).toBe(70);
      expect(svc.extractScoreFromMarkdown('MEDIUM risk profile overall')).toBe(50);
      expect(svc.extractScoreFromMarkdown('Low impact migration')).toBe(25);
    });

    it('caps score at 100', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svc = service as any;
      const md = 'Risk Score: 999\n';
      expect(svc.extractScoreFromMarkdown(md)).toBe(100);
    });
  });

  describe('getLatest', () => {
    it('returns null when no assessment found', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      const result = await service.getLatest('proj-1');
      expect(result).toBeNull();
    });

    it('returns latest assessment', async () => {
      const assessment = { id: 'risk-1', migrationProjectId: 'proj-1', overallScore: 65 };
      (mockRepo.findOne as jest.Mock).mockResolvedValueOnce(assessment);
      const result = await service.getLatest('proj-1');
      expect(result).toBe(assessment);
    });

    it('scopes latest assessment lookup to the authenticated tenant', async () => {
      const assessment = { id: 'risk-tenant', migrationProjectId: 'proj-1', tenantId: 'tenant-a', overallScore: 65 };
      (mockRepo.findOne as jest.Mock).mockResolvedValueOnce(assessment);

      await expect(service.getLatest('proj-1', 'tenant-a')).resolves.toBe(assessment);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1', tenantId: 'tenant-a' },
        order: { createdAt: 'DESC' },
      });
    });
  });

  describe('assessDeterministically', () => {
    it('scores migration facts without invoking an AI provider', async () => {
      mockRepo.create.mockImplementation((value: unknown) => value);
      mockRepo.save.mockImplementationOnce((value: unknown) => Promise.resolve({
        ...(value as object), id: 'risk-1', createdAt: new Date(),
      } as RiskAssessmentEntity));
      const result = await service.assessDeterministically('proj-1', {
        projectName: 'Production', scenario: 'server-migration', subScenario: 'physical-to-hyperv',
        assets: [{ hostname: 'app-1', assetType: 'server', roles: ['web'], criticality: 'high' }],
        dependencies: [], estimatedDowntimeMinutes: 30, hasProductionTraffic: true,
        hasClusteredServices: false, hasExternalDependencies: false,
      } as any);

      expect(result.overallScore).toBe(100);
      expect(result.overallLevel).toBe('critical');
      expect(result.generatedBy).toBe('deterministic-rules');
      expect(result.factors[0].id).toBe('traffic.production');
      expect(mockFindingsRepo.save).toHaveBeenCalledWith(expect.arrayContaining([
        expect.objectContaining({ assessmentId: 'risk-1', ruleId: 'traffic.production', result: 'fail' }),
      ]));
      expect(AiAdapterFactory.create).not.toHaveBeenCalled();
    });

    it('returns an empty low-risk report for a small, inactive scope', async () => {
      mockRepo.create.mockImplementation((value: unknown) => value);
      mockRepo.save.mockImplementation((value: unknown) => Promise.resolve(value as { id: string; createdAt: Date }));
      const result = await service.assessDeterministically('proj-1', {
        projectName: 'Test', scenario: 'server-migration', subScenario: 'physical-to-hyperv',
        assets: [], dependencies: [], estimatedDowntimeMinutes: 10, hasProductionTraffic: false,
        hasClusteredServices: false, hasExternalDependencies: false,
      } as any);
      expect(result.overallScore).toBe(0);
      expect(result.overallLevel).toBe('low');
      expect(result.factors).toEqual([]);
    });
  });
});
