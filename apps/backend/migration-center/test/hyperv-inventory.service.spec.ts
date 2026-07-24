jest.mock('@pwt-ms/discovery-adapters', () => {
  const mockInv = jest.fn();
  const MockAdapter = jest.fn(() => ({ inventory: mockInv }));
  (MockAdapter as any).__mockInventory = mockInv;
  return { HyperVAdapter: MockAdapter };
});

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bull';
import { HyperVInventoryService } from '../src/hyperv-inventory/hyperv-inventory.service';
import { HyperVHostEntity } from '../src/hyperv-inventory/entities/hyperv-host.entity';
import { HyperVVMEntity } from '../src/hyperv-inventory/entities/hyperv-vm.entity';
import { HyperVClusterEntity } from '../src/hyperv-inventory/entities/hyperv-cluster.entity';

const { HyperVAdapter } = jest.requireMock('@pwt-ms/discovery-adapters');
const mockInventory: jest.Mock = (HyperVAdapter as any).__mockInventory;

const makeRepo = () => ({
  create: jest.fn((v) => v),
  save: jest.fn((v) => Promise.resolve(Array.isArray(v) ? v.map((i) => ({ ...i, id: 'new-id' })) : { ...v, id: 'new-id' })),
  find: jest.fn(),
  findOne: jest.fn(),
  delete: jest.fn(),
});

// discoverAndPersist() now runs inside `this.hostRepo.manager.transaction(...)`.
// Dispatches manager.{create,save,find,findOne,delete}(EntityClass, ...) to
// the same per-entity repo mocks the rest of this suite asserts against.
interface MockManager {
  create: jest.Mock;
  save: jest.Mock;
  find: jest.Mock;
  findOne: jest.Mock;
  delete: jest.Mock;
  transaction: jest.Mock;
}

function makeManager(reposByEntity: Map<unknown, ReturnType<typeof makeRepo>>): MockManager {
  const manager: MockManager = {
    create: jest.fn((EntityClass: unknown, data: unknown) => reposByEntity.get(EntityClass)!.create(data)),
    save: jest.fn((EntityClass: unknown, data: unknown) => reposByEntity.get(EntityClass)!.save(data)),
    find: jest.fn((EntityClass: unknown, opts: unknown) => reposByEntity.get(EntityClass)!.find(opts)),
    findOne: jest.fn((EntityClass: unknown, opts: unknown) => reposByEntity.get(EntityClass)!.findOne(opts)),
    delete: jest.fn((EntityClass: unknown, criteria: unknown) => reposByEntity.get(EntityClass)!.delete(criteria)),
    transaction: jest.fn(async (cb: (m: MockManager) => Promise<unknown>) => cb(manager)),
  };
  return manager;
}

const mockQueue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };

const SAMPLE_HOST = {
  hostname: 'WIN-HOST-01',
  ipAddress: '10.0.0.1',
  fqdn: 'WIN-HOST-01.lab.local',
  osVersion: 'Windows Server 2022',
  osBuild: '20348',
  cpuSockets: 2,
  cpuCoresPerSocket: 8,
  cpuLogicalProcessors: 32,
  cpuModel: 'Intel Xeon',
  totalRamGb: 128,
  freeRamGb: 64,
  hypervVersion: '10.0.20348',
  clusterName: 'CLUSTER01',
  scvmmManaged: false,
  numaNodes: [],
  virtualSwitches: [],
  storagePools: [],
  totalVMs: 5,
  runningVMs: 4,
};

const SAMPLE_VM = {
  vmName: 'DC01',
  vmId: 'vm-uuid-1',
  generation: 2,
  state: 'Running',
  cpuCount: 4,
  memoryAssignedGb: 8,
  memoryDemandGb: 6,
  memoryDynamicMin: 2,
  memoryDynamicMax: 16,
  uptime: 3600,
  integrationServicesVersion: '6.3.9600',
  checkpointCount: 0,
  replicationState: 'None',
  replicationHealth: 'NotApplicable',
  virtualDisks: [],
  networkAdapters: [],
  guestOsType: 'windows',
  guestOsVersion: 'Windows Server 2019',
  ipAddresses: ['192.168.1.10'],
};

const SAMPLE_CLUSTER = {
  clusterName: 'CLUSTER01',
  fqdn: 'CLUSTER01.lab.local',
  nodeCount: 2,
  csvPaths: ['C:\\ClusterStorage\\Volume1'],
  quorumType: 'NodeMajority',
  totalCpuCores: 16,
  totalRamGb: 256,
  totalVMs: 10,
};

describe('HyperVInventoryService', () => {
  let service: HyperVInventoryService;
  let hostRepo: ReturnType<typeof makeRepo>;
  let vmRepo: ReturnType<typeof makeRepo>;
  let clusterRepo: ReturnType<typeof makeRepo>;

  beforeEach(async () => {
    hostRepo = makeRepo();
    vmRepo = makeRepo();
    clusterRepo = makeRepo();

    const manager = makeManager(new Map<unknown, ReturnType<typeof makeRepo>>([
      [HyperVHostEntity, hostRepo],
      [HyperVVMEntity, vmRepo],
      [HyperVClusterEntity, clusterRepo],
    ]));
    (hostRepo as unknown as { manager: unknown }).manager = manager;
    clusterRepo.find.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HyperVInventoryService,
        { provide: getRepositoryToken(HyperVHostEntity), useValue: hostRepo },
        { provide: getRepositoryToken(HyperVVMEntity), useValue: vmRepo },
        { provide: getRepositoryToken(HyperVClusterEntity), useValue: clusterRepo },
        { provide: getQueueToken('hyperv-discovery'), useValue: mockQueue },
      ],
    }).compile();

    service = module.get<HyperVInventoryService>(HyperVInventoryService);
    jest.clearAllMocks();
    mockQueue.add.mockResolvedValue({ id: 'job-1' });
  });

  describe('enqueueDiscovery()', () => {
    it('adds a job to the queue and returns jobId', async () => {
      const dto = { host: '10.0.0.1', migrationProjectId: 'proj-1', username: 'admin', password: 'secret' } as any;
      const result = await service.enqueueDiscovery(dto);
      expect(mockQueue.add).toHaveBeenCalledWith('discover-host', dto, { attempts: 2, backoff: 5000 });
      expect(result).toEqual({ jobId: 'job-1' });
    });
  });

  describe('discoverAndPersist()', () => {
    const BASE_DTO = {
      host: '10.0.0.1',
      migrationProjectId: 'proj-1',
      username: 'admin',
      password: 'secret',
    } as any;

    it('creates new host entity when none exists', async () => {
      hostRepo.findOne.mockResolvedValue(null);
      clusterRepo.findOne.mockResolvedValue(null);
      hostRepo.save.mockResolvedValue({ ...SAMPLE_HOST, id: 'host-new', migrationProjectId: 'proj-1' });
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);
      clusterRepo.save.mockResolvedValue({});

      mockInventory.mockResolvedValue({
        success: true,
        data: { host: SAMPLE_HOST, vms: [SAMPLE_VM], clusters: [SAMPLE_CLUSTER] },
      });

      const result = await service.discoverAndPersist(BASE_DTO);

      expect(hostRepo.findOne).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1', hostname: SAMPLE_HOST.hostname },
      });
      expect(hostRepo.create).toHaveBeenCalled();
      expect(hostRepo.save).toHaveBeenCalled();
      expect(vmRepo.delete).toHaveBeenCalledWith({ hostId: expect.any(String) });
      expect(vmRepo.save).toHaveBeenCalled();
      expect(result.vmsCount).toBe(1);
      expect(result.clustersCount).toBe(1);
    });

    it('updates existing host entity when found', async () => {
      const existingHost = { id: 'host-existing', ...SAMPLE_HOST, migrationProjectId: 'proj-1' } as any;
      hostRepo.findOne.mockResolvedValue(existingHost);
      hostRepo.save.mockResolvedValue(existingHost);
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);
      clusterRepo.findOne.mockResolvedValue(null);
      clusterRepo.save.mockResolvedValue({});

      mockInventory.mockResolvedValue({
        success: true,
        data: { host: SAMPLE_HOST, vms: [], clusters: [] },
      });

      const result = await service.discoverAndPersist(BASE_DTO);

      expect(hostRepo.create).not.toHaveBeenCalled();
      expect(result.vmsCount).toBe(0);
      expect(result.clustersCount).toBe(0);
    });

    it('updates existing cluster when found', async () => {
      hostRepo.findOne.mockResolvedValue(null);
      hostRepo.save.mockResolvedValue({ ...SAMPLE_HOST, id: 'host-new', migrationProjectId: 'proj-1' });
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);

      const existingCluster = { id: 'cl-1', ...SAMPLE_CLUSTER, migrationProjectId: 'proj-1' } as any;
      clusterRepo.find.mockResolvedValue([existingCluster]);
      clusterRepo.save.mockResolvedValue([existingCluster]);

      mockInventory.mockResolvedValue({
        success: true,
        data: { host: SAMPLE_HOST, vms: [], clusters: [SAMPLE_CLUSTER] },
      });

      const result = await service.discoverAndPersist(BASE_DTO);

      expect(clusterRepo.create).not.toHaveBeenCalled();
      expect(result.clustersCount).toBe(1);
    });

    it('maps ignoreSslErrors to verifyCert when provided', async () => {
      hostRepo.findOne.mockResolvedValue(null);
      hostRepo.save.mockResolvedValue({ ...SAMPLE_HOST, id: 'host-new', migrationProjectId: 'proj-1' });
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);

      mockInventory.mockResolvedValue({
        success: true,
        data: { host: SAMPLE_HOST, vms: [], clusters: [] },
      });

      const dto = { ...BASE_DTO, ignoreSslErrors: true };
      await service.discoverAndPersist(dto);

      expect(mockInventory).toHaveBeenCalledWith(
        BASE_DTO.host,
        expect.objectContaining({ verifyCert: false }),
      );
    });

    it('uses undefined verifyCert when ignoreSslErrors not provided', async () => {
      hostRepo.findOne.mockResolvedValue(null);
      hostRepo.save.mockResolvedValue({ ...SAMPLE_HOST, id: 'host-new', migrationProjectId: 'proj-1' });
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);

      mockInventory.mockResolvedValue({
        success: true,
        data: { host: SAMPLE_HOST, vms: [], clusters: [] },
      });

      await service.discoverAndPersist(BASE_DTO);

      expect(mockInventory).toHaveBeenCalledWith(
        BASE_DTO.host,
        expect.objectContaining({ verifyCert: undefined }),
      );
    });

    it('throws when adapter returns failure', async () => {
      mockInventory.mockResolvedValue({ success: false, error: 'Connection refused' });
      await expect(service.discoverAndPersist(BASE_DTO)).rejects.toThrow('Hyper-V discovery failed');
    });

    it('throws when adapter returns success=true but no data', async () => {
      mockInventory.mockResolvedValue({ success: true, data: null });
      await expect(service.discoverAndPersist(BASE_DTO)).rejects.toThrow('Hyper-V discovery failed');
    });
  });

  describe('getHosts()', () => {
    it('returns hosts ordered by hostname', async () => {
      const hosts = [{ id: 'h1', hostname: 'HOST-A' }];
      hostRepo.find.mockResolvedValue(hosts);
      const result = await service.getHosts('proj-1');
      expect(hostRepo.find).toHaveBeenCalledWith({ where: { migrationProjectId: 'proj-1' }, order: { hostname: 'ASC' } });
      expect(result).toBe(hosts);
    });
  });

  describe('getVMs()', () => {
    it('returns VMs without hostId filter', async () => {
      vmRepo.find.mockResolvedValue([]);
      await service.getVMs('proj-1');
      expect(vmRepo.find).toHaveBeenCalledWith({ where: { migrationProjectId: 'proj-1' }, order: { vmName: 'ASC' } });
    });

    it('returns VMs filtered by hostId', async () => {
      vmRepo.find.mockResolvedValue([]);
      await service.getVMs('proj-1', 'host-1');
      expect(vmRepo.find).toHaveBeenCalledWith({
        where: { migrationProjectId: 'proj-1', hostId: 'host-1' },
        order: { vmName: 'ASC' },
      });
    });
  });

  describe('getClusters()', () => {
    it('returns clusters ordered by clusterName', async () => {
      const clusters = [{ id: 'cl-1', clusterName: 'CLUSTER01' }];
      clusterRepo.find.mockResolvedValue(clusters);
      const result = await service.getClusters('proj-1');
      expect(clusterRepo.find).toHaveBeenCalledWith({ where: { migrationProjectId: 'proj-1' }, order: { clusterName: 'ASC' } });
      expect(result).toBe(clusters);
    });
  });
});
