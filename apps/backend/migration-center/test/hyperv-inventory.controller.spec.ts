// packages/logger pulls uuid (incomplete local install); only the DI token is needed here (via @pwt-ms/audit).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  HyperVAdapter: jest.fn(() => ({ inventory: jest.fn() })),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { HyperVInventoryController } from '../src/hyperv-inventory/hyperv-inventory.controller';
import { HyperVInventoryService } from '../src/hyperv-inventory/hyperv-inventory.service';

const mockService = {
  enqueueDiscovery: jest.fn(),
  discoverAndPersist: jest.fn(),
  getHosts: jest.fn(),
  getVMs: jest.fn(),
  getClusters: jest.fn(),
};

describe('HyperVInventoryController', () => {
  let controller: HyperVInventoryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HyperVInventoryController],
      providers: [{ provide: HyperVInventoryService, useValue: mockService }],
    }).compile();
    controller = module.get<HyperVInventoryController>(HyperVInventoryController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  it('discover() enqueues discovery and returns jobId', async () => {
    const dto = { host: '10.0.0.1', migrationProjectId: 'proj-1', credentialId: '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11' } as any;
    mockService.enqueueDiscovery.mockResolvedValue({ jobId: 'job-42' });
    const result = await controller.discover(dto);
    expect(result).toEqual({ jobId: 'job-42' });
    expect(mockService.enqueueDiscovery).toHaveBeenCalledWith(dto);
  });

  it('discoverSync() discovers synchronously and returns result', async () => {
    const dto = { host: '10.0.0.2', migrationProjectId: 'proj-1', credentialId: '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11' } as any;
    const result = { host: { hostname: 'win-host-1' }, vmsCount: 5, clustersCount: 1 };
    mockService.discoverAndPersist.mockResolvedValue(result);
    expect(await controller.discoverSync(dto)).toBe(result);
    expect(mockService.discoverAndPersist).toHaveBeenCalledWith(dto);
  });

  it('getHosts() returns discovered hosts for a project', async () => {
    const hosts = [{ id: 'h1', hostname: 'win-host-1' }];
    mockService.getHosts.mockResolvedValue(hosts);
    expect(await controller.getHosts('proj-1')).toBe(hosts);
    expect(mockService.getHosts).toHaveBeenCalledWith('proj-1');
  });

  it('getVMs() returns VMs without hostId filter', async () => {
    const vms = [{ id: 'vm-1', vmName: 'DC01' }];
    mockService.getVMs.mockResolvedValue(vms);
    expect(await controller.getVMs('proj-1')).toBe(vms);
    expect(mockService.getVMs).toHaveBeenCalledWith('proj-1', undefined);
  });

  it('getVMs() returns VMs filtered by hostId', async () => {
    const vms = [{ id: 'vm-2', vmName: 'WEB01' }];
    mockService.getVMs.mockResolvedValue(vms);
    expect(await controller.getVMs('proj-1', 'h1')).toBe(vms);
    expect(mockService.getVMs).toHaveBeenCalledWith('proj-1', 'h1');
  });

  it('getClusters() returns discovered clusters', async () => {
    const clusters = [{ id: 'cl-1', clusterName: 'CLUSTER01' }];
    mockService.getClusters.mockResolvedValue(clusters);
    expect(await controller.getClusters('proj-1')).toBe(clusters);
    expect(mockService.getClusters).toHaveBeenCalledWith('proj-1');
  });
});
