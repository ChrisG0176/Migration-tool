// M2-05: StandaloneInventoryController delegates to the service with the JWT user and request id;
// legacy routes keep their signatures (deprecated, one release).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import 'reflect-metadata';
import { HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { Test, TestingModule } from '@nestjs/testing';
import { StandaloneInventoryController } from '../src/standalone-inventory/standalone-inventory.controller';
import { StandaloneInventoryService } from '../src/standalone-inventory/standalone-inventory.service';

const mockService = {
  registerServer: jest.fn(),
  listServers: jest.fn(),
  getServerDetail: jest.fn(),
  updateServer: jest.fn(),
  removeServer: jest.fn(),
  testConnection: jest.fn(),
  enqueueDiscovery: jest.fn(),
  listRuns: jest.fn(),
  getRun: jest.fn(),
  upsert: jest.fn(),
  getServers: jest.fn(),
  getInventorySummary: jest.fn(),
  getServer: jest.fn(),
  deleteServer: jest.fn(),
};

const user = { sub: 'u1', realm_access: { roles: ['engineer'] } } as never;
const ID = '9b0c1d2e-0000-4000-8000-000000000001';

describe('StandaloneInventoryController', () => {
  let controller: StandaloneInventoryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [StandaloneInventoryController],
      providers: [{ provide: StandaloneInventoryService, useValue: mockService }],
    }).compile();
    controller = module.get(StandaloneInventoryController);
    jest.clearAllMocks();
  });

  it('new routes delegate with user and request id', async () => {
    const dto = { migrationProjectId: 'p', address: '10.1.1.1', osFamily: 'linux', credentialId: 'c' } as never;
    mockService.registerServer.mockResolvedValue({ id: ID });
    expect(await controller.registerServer(dto, user, 'rid')).toEqual({ id: ID });
    expect(mockService.registerServer).toHaveBeenCalledWith(dto, user, 'rid');

    await controller.listServers({ migrationProjectId: 'p', osFamily: 'linux' });
    expect(mockService.listServers).toHaveBeenCalledWith({ migrationProjectId: 'p', osFamily: 'linux' });
    await controller.getServerDetail(ID);
    expect(mockService.getServerDetail).toHaveBeenCalledWith(ID);
    await controller.updateServer(ID, { port: 22 }, user, 'rid');
    expect(mockService.updateServer).toHaveBeenCalledWith(ID, { port: 22 }, user, 'rid');
    await controller.removeServer(ID, user, 'rid');
    expect(mockService.removeServer).toHaveBeenCalledWith(ID, user, 'rid');
    await controller.testConnection(ID, user, 'rid');
    expect(mockService.testConnection).toHaveBeenCalledWith(ID, user, 'rid');
    mockService.enqueueDiscovery.mockResolvedValue({ runId: 'r1' });
    expect(await controller.discoverServer(ID, user, 'rid')).toEqual({ runId: 'r1' });
    expect(mockService.enqueueDiscovery).toHaveBeenCalledWith(ID, 'manual', user, 'rid');
    await controller.listRuns(ID, 10);
    expect(mockService.listRuns).toHaveBeenCalledWith(ID, 10);
    await controller.getRun(ID);
    expect(mockService.getRun).toHaveBeenCalledWith(ID);
  });

  it('status codes: discover 202, test-connection 200, delete 204', () => {
    const proto = StandaloneInventoryController.prototype as unknown as Record<string, object>;
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.discoverServer)).toBe(HttpStatus.ACCEPTED);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.testConnection)).toBe(HttpStatus.OK);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.removeServer)).toBe(HttpStatus.NO_CONTENT);
  });

  it('legacy routes are marked deprecated in Swagger and keep delegating', async () => {
    const proto = StandaloneInventoryController.prototype as unknown as Record<string, object>;
    for (const name of ['upsert', 'getServers', 'getSummary', 'getServer', 'deleteServer']) {
      expect(Reflect.getMetadata(DECORATORS.API_OPERATION, proto[name])).toMatchObject({ deprecated: true });
    }
    for (const name of ['registerServer', 'listServers', 'getServerDetail', 'discoverServer']) {
      expect(Reflect.getMetadata(DECORATORS.API_OPERATION, proto[name]).deprecated).toBeUndefined();
    }
    const data = { hostname: 'web-01', osType: 'windows' } as never;
    mockService.upsert.mockResolvedValue({ id: 'srv-1' });
    expect(await controller.upsert('proj-1', data, user)).toEqual({ id: 'srv-1' });
    expect(mockService.upsert).toHaveBeenCalledWith('proj-1', data, user);
    await controller.getServers('proj-1', 'linux');
    expect(mockService.getServers).toHaveBeenCalledWith('proj-1', 'linux');
    await controller.getSummary('proj-1');
    expect(mockService.getInventorySummary).toHaveBeenCalledWith('proj-1');
    await controller.getServer('srv-1');
    expect(mockService.getServer).toHaveBeenCalledWith('srv-1');
    await controller.deleteServer('srv-1', user, 'rid');
    expect(mockService.deleteServer).toHaveBeenCalledWith('srv-1', user, 'rid');
  });
});
