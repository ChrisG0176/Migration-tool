// packages/logger pulls uuid (incomplete local install); only the DI token is needed here (via @pwt-ms/audit).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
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
import { CredentialsService } from '../src/credentials/credentials.service';

const CRED_ID = '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11';
const makeCredentials = () => ({
  get: jest.fn(),
  resolveSecret: jest.fn(),
});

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
  let credentials: ReturnType<typeof makeCredentials>;

  beforeEach(async () => {
    credentials = makeCredentials();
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
        { provide: CredentialsService, useValue: credentials },
      ],
    }).compile();

    service = module.get<HyperVInventoryService>(HyperVInventoryService);
    jest.clearAllMocks();
    mockQueue.add.mockResolvedValue({ id: 'job-1' });
    credentials.get.mockResolvedValue({ id: CRED_ID, kind: 'winrm', username: 'admin' });
    credentials.resolveSecret.mockImplementation(async () => ({
      id: CRED_ID, kind: 'winrm', username: 'admin', domain: 'CORP', secret: 'S3cr3t!',
    }));
  });

  describe('enqueueDiscovery()', () => {
    const DTO = { host: '10.0.0.1', migrationProjectId: 'proj-1', credentialId: CRED_ID, winrmPort: 5986, winrmScheme: 'https' as const };

    it('adds a job with the credentialId, retention limits, and returns jobId', async () => {
      const result = await service.enqueueDiscovery(DTO);
      expect(credentials.get).toHaveBeenCalledWith(CRED_ID);
      expect(credentials.resolveSecret).not.toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledWith(
        'discover-host',
        { ...DTO, ignoreSslErrors: undefined },
        {
          attempts: 2,
          backoff: 5000,
          removeOnComplete: { age: 86400, count: 1000 },
          removeOnFail: { age: 604800 },
        },
      );
      expect(result).toEqual({ jobId: 'job-1' });
    });

    it('M0-05: the queued job payload contains no password/secret keys or values', async () => {
      // Even if a caller smuggles legacy fields past validation, they are not copied into the job.
      await service.enqueueDiscovery({ ...DTO, username: 'admin', password: 'hunter2', secret: 'x' } as any);
      const payload = mockQueue.add.mock.calls[0][1] as Record<string, unknown>;
      const keys = Object.keys(payload).map((k) => k.toLowerCase());
      for (const forbidden of ['password', 'secret', 'passphrase', 'username', 'domain', 'privatekey']) {
        expect(keys.some((k) => k.includes(forbidden))).toBe(false);
      }
      expect(JSON.stringify(payload)).not.toContain('hunter2');
      expect(payload['credentialId']).toBe(CRED_ID);
    });

    it('rejects a credential of the wrong kind before queueing', async () => {
      credentials.get.mockResolvedValue({ id: CRED_ID, kind: 'ssh-key', username: 'root' });
      await expect(service.enqueueDiscovery(DTO)).rejects.toThrow('needs winrm');
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('propagates an unknown credential (404) without queueing', async () => {
      credentials.get.mockRejectedValue(new Error('Credential not found'));
      await expect(service.enqueueDiscovery(DTO)).rejects.toThrow('not found');
      expect(mockQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('discoverAndPersist()', () => {
    const BASE_DTO = {
      host: '10.0.0.1',
      migrationProjectId: 'proj-1',
      credentialId: CRED_ID,
    } as any;

    it('resolves the winrm credential in-process right before connecting', async () => {
      hostRepo.findOne.mockResolvedValue(null);
      hostRepo.save.mockResolvedValue({ ...SAMPLE_HOST, id: 'host-new', migrationProjectId: 'proj-1' });
      vmRepo.delete.mockResolvedValue({});
      vmRepo.save.mockResolvedValue([]);
      let credsSeenByAdapter: Record<string, unknown> | undefined;
      mockInventory.mockImplementation(async (_host: string, creds: Record<string, unknown>) => {
        credsSeenByAdapter = { ...creds };
        return { success: true, data: { host: SAMPLE_HOST, vms: [], clusters: [] } };
      });

      await service.discoverAndPersist(BASE_DTO);

      expect(credentials.resolveSecret).toHaveBeenCalledWith(
        CRED_ID,
        { actorId: 'system:migration-center', purpose: 'hyperv-discovery' },
        ['winrm'],
      );
      expect(credsSeenByAdapter).toEqual(expect.objectContaining({ username: 'admin', password: 'S3cr3t!', domain: 'CORP' }));
      // The adapter's creds object is cleared after the call.
      const passedCreds = mockInventory.mock.calls[0][1] as Record<string, unknown>;
      expect(passedCreds['password']).toBe('');
    });

    it('does not connect when the credential cannot be resolved', async () => {
      credentials.resolveSecret.mockRejectedValue(new Error('Credential could not be resolved'));
      await expect(service.discoverAndPersist(BASE_DTO)).rejects.toThrow('Credential could not be resolved');
      expect(mockInventory).not.toHaveBeenCalled();
    });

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
