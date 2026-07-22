import { Test, TestingModule } from '@nestjs/testing';
import { StandaloneInventoryController } from '../src/standalone-inventory/standalone-inventory.controller';
import { StandaloneInventoryService } from '../src/standalone-inventory/standalone-inventory.service';

const mockService = {
  upsert: jest.fn(),
  getServers: jest.fn(),
  getInventorySummary: jest.fn(),
  getServer: jest.fn(),
  deleteServer: jest.fn(),
};

describe('StandaloneInventoryController', () => {
  let controller: StandaloneInventoryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [StandaloneInventoryController],
      providers: [{ provide: StandaloneInventoryService, useValue: mockService }],
    }).compile();
    controller = module.get<StandaloneInventoryController>(StandaloneInventoryController);
    jest.clearAllMocks();
  });

  it('should be defined', () => expect(controller).toBeDefined());

  it('upsert() adds or updates a server', async () => {
    const data = { hostname: 'web-01', osType: 'windows' };
    const server = { id: 'srv-1', ...data };
    mockService.upsert.mockResolvedValue(server);
    expect(await controller.upsert('proj-1', data as any)).toBe(server);
    expect(mockService.upsert).toHaveBeenCalledWith('proj-1', data);
  });

  it('getServers() returns all servers without osType filter', async () => {
    const servers = [{ id: 'srv-1', hostname: 'web-01' }];
    mockService.getServers.mockResolvedValue(servers);
    expect(await controller.getServers('proj-1')).toBe(servers);
    expect(mockService.getServers).toHaveBeenCalledWith('proj-1', undefined);
  });

  it('getServers() returns filtered servers by osType', async () => {
    const servers = [{ id: 'srv-2', hostname: 'linux-01', osType: 'linux' }];
    mockService.getServers.mockResolvedValue(servers);
    expect(await controller.getServers('proj-1', 'linux')).toBe(servers);
    expect(mockService.getServers).toHaveBeenCalledWith('proj-1', 'linux');
  });

  it('getSummary() returns inventory summary', async () => {
    const summary = { total: 5, windows: 3, linux: 2, domainJoined: 2, topRoles: [], totalCpuCores: 32, totalRamGb: 128, totalDiskGb: 2000 };
    mockService.getInventorySummary.mockResolvedValue(summary);
    expect(await controller.getSummary('proj-1')).toBe(summary);
    expect(mockService.getInventorySummary).toHaveBeenCalledWith('proj-1');
  });

  it('getServer() returns a single server by id', async () => {
    const server = { id: 'srv-1', hostname: 'web-01' };
    mockService.getServer.mockResolvedValue(server);
    expect(await controller.getServer('srv-1')).toBe(server);
    expect(mockService.getServer).toHaveBeenCalledWith('srv-1');
  });

  it('deleteServer() removes a server', async () => {
    mockService.deleteServer.mockResolvedValue(undefined);
    await controller.deleteServer('srv-1');
    expect(mockService.deleteServer).toHaveBeenCalledWith('srv-1');
  });
});
