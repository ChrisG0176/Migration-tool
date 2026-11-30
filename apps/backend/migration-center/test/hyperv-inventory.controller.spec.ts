// M1-06: HyperVInventoryController delegates to the service with the JWT user / request id, and
// route metadata matches IMPLEMENTATION_PLAN §4/§4a. DTO validation is checked with the same
// ValidationPipe options as main.ts.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import 'reflect-metadata';
import { BadRequestException, RequestMethod, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { Test } from '@nestjs/testing';
import { HyperVInventoryController } from '../src/hyperv-inventory/hyperv-inventory.controller';
import { HyperVInventoryService } from '../src/hyperv-inventory/hyperv-inventory.service';
import { DiscoverHyperVDto } from '../src/hyperv-inventory/dto/discover-hyperv.dto';
import { ListHyperVVmsQueryDto, RegisterHyperVHostDto, UpdateHyperVHostDto } from '../src/hyperv-inventory/dto/host.dto';

const ID = '3f0d6c1a-8a51-4f38-9d0e-1b2c3d4e5f60';
const PROJECT = '6f1c2b8e-1d7a-4c7e-9b1a-3e5f7a9c0d11';
const CRED = '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11';
const user = { sub: 'u1', realm_access: { roles: ['engineer'] } };

const service = {
  registerHost: jest.fn(), listHosts: jest.fn(), getHost: jest.fn(), updateHost: jest.fn(), deleteHost: jest.fn(),
  testConnection: jest.fn(), enqueueDiscovery: jest.fn(), listRuns: jest.fn(), listSwitches: jest.fn(), getRun: jest.fn(),
  listVms: jest.fn(), getVm: jest.fn(), getClusters: jest.fn(), legacyDiscover: jest.fn(), legacyDiscoverSync: jest.fn(),
};

const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, stopAtFirstError: false });
const body = (metatype: new () => object, value: unknown) => pipe.transform(value, { type: 'body', metatype });

describe('HyperVInventoryController (M1-06)', () => {
  let controller: HyperVInventoryController;

  beforeEach(async () => {
    jest.clearAllMocks();
    for (const fn of Object.values(service)) fn.mockResolvedValue('ok');
    const moduleRef = await Test.createTestingModule({
      controllers: [HyperVInventoryController],
      providers: [{ provide: HyperVInventoryService, useValue: service }],
    }).compile();
    controller = moduleRef.get(HyperVInventoryController);
  });

  it('delegates every route with user and request id', async () => {
    const reg = { migrationProjectId: PROJECT, address: 'hv01', role: 'source', credentialId: CRED } as RegisterHyperVHostDto;
    await controller.registerHost(reg, user as never, 'req-1');
    expect(service.registerHost).toHaveBeenCalledWith(reg, user, 'req-1');
    await controller.listHosts(PROJECT);
    expect(service.listHosts).toHaveBeenCalledWith(PROJECT);
    await controller.getHost(ID);
    await controller.updateHost(ID, { role: 'target' }, user as never, 'req-2');
    expect(service.updateHost).toHaveBeenCalledWith(ID, { role: 'target' }, user, 'req-2');
    await controller.deleteHost(ID, user as never);
    expect(service.deleteHost).toHaveBeenCalledWith(ID, user, undefined);
    await controller.testConnection(ID, user as never);
    expect(service.testConnection).toHaveBeenCalledWith(ID, user, undefined);
    await controller.discoverHost(ID, user as never, 'req-3');
    expect(service.enqueueDiscovery).toHaveBeenCalledWith(ID, 'manual', user, 'req-3');
    await controller.listRuns(ID, 10);
    expect(service.listRuns).toHaveBeenCalledWith(ID, 10);
    await controller.listSwitches(ID);
    await controller.getRun(ID);
    await controller.listVms({ hostId: ID });
    expect(service.listVms).toHaveBeenCalledWith({ hostId: ID });
    await controller.getVm(ID);
    await controller.getClusters(PROJECT);
    const legacy = { migrationProjectId: PROJECT, host: 'hv01', credentialId: CRED } as DiscoverHyperVDto;
    await controller.discover(legacy, user as never);
    expect(service.legacyDiscover).toHaveBeenCalledWith(legacy, user, undefined);
    await controller.discoverSync(legacy, user as never);
    expect(service.legacyDiscoverSync).toHaveBeenCalledWith(legacy, user, undefined);
  });

  const proto = HyperVInventoryController.prototype as unknown as Record<string, object>;
  it.each([
    ['registerHost', RequestMethod.POST, 'hosts'],
    ['listHosts', RequestMethod.GET, 'hosts'],
    ['getHost', RequestMethod.GET, 'hosts/:id'],
    ['updateHost', RequestMethod.PATCH, 'hosts/:id'],
    ['deleteHost', RequestMethod.DELETE, 'hosts/:id'],
    ['testConnection', RequestMethod.POST, 'hosts/:id/test-connection'],
    ['discoverHost', RequestMethod.POST, 'hosts/:id/discover'],
    ['listRuns', RequestMethod.GET, 'hosts/:id/runs'],
    ['listSwitches', RequestMethod.GET, 'hosts/:id/switches'],
    ['getRun', RequestMethod.GET, 'runs/:runId'],
    ['listVms', RequestMethod.GET, 'vms'],
    ['getVm', RequestMethod.GET, 'vms/:id'],
    ['discover', RequestMethod.POST, 'discover'],
    ['discoverSync', RequestMethod.POST, 'discover/sync'],
  ])('%s is %s /hyperv-inventory/%s', (name, method, path) => {
    expect(Reflect.getMetadata(METHOD_METADATA, proto[name])).toBe(method);
    expect(Reflect.getMetadata(PATH_METADATA, proto[name])).toBe(path);
  });

  it('status codes: POST /hosts 201 (Nest default), discover 202, test-connection 200, delete 204', () => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.registerHost)).toBeUndefined();
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.discoverHost)).toBe(202);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.testConnection)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.deleteHost)).toBe(204);
  });

  it('legacy routes are marked deprecated in Swagger', () => {
    for (const name of ['discover', 'discoverSync']) {
      expect(Reflect.getMetadata(DECORATORS.API_OPERATION, proto[name])).toMatchObject({ deprecated: true });
    }
    expect(Reflect.getMetadata(DECORATORS.API_OPERATION, proto.registerHost).deprecated).toBeUndefined();
  });
});

describe('Hyper-V DTO validation (main.ts ValidationPipe options)', () => {
  it('register: valid body passes; uuid project, address shape, role, scheme, port range enforced; unknown fields rejected', async () => {
    const ok = await body(RegisterHyperVHostDto, { migrationProjectId: PROJECT, address: 'hv01.lab.local', role: 'both', credentialId: CRED, winrmScheme: 'http', winrmPort: 5985, verifyCert: false });
    expect(ok).toBeInstanceOf(RegisterHyperVHostDto);
    await expect(body(RegisterHyperVHostDto, { migrationProjectId: PROJECT, address: 'fe80::1%eth0', role: 'source', credentialId: CRED })).resolves.toBeDefined();
    for (const bad of [
      { migrationProjectId: 'proj-1', address: 'hv01', role: 'source', credentialId: CRED },
      { migrationProjectId: PROJECT, address: 'https://hv01:5986', role: 'source', credentialId: CRED },
      { migrationProjectId: PROJECT, address: 'admin@hv01', role: 'source', credentialId: CRED },
      { migrationProjectId: PROJECT, address: 'hv 01', role: 'source', credentialId: CRED },
      { migrationProjectId: PROJECT, address: 'hv01', role: 'primary', credentialId: CRED },
      { migrationProjectId: PROJECT, address: 'hv01', role: 'source', credentialId: 'x' },
      { migrationProjectId: PROJECT, address: 'hv01', role: 'source', credentialId: CRED, winrmScheme: 'ftp' },
      { migrationProjectId: PROJECT, address: 'hv01', role: 'source', credentialId: CRED, winrmPort: 70000 },
      { migrationProjectId: PROJECT, address: 'hv01', role: 'source', credentialId: CRED, password: 'nope' },
    ]) {
      await expect(body(RegisterHyperVHostDto, bad)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('update / list-vms / legacy DTOs', async () => {
    await expect(body(UpdateHyperVHostDto, { role: 'target' })).resolves.toBeDefined();
    await expect(body(UpdateHyperVHostDto, { migrationProjectId: PROJECT })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ hostId: ID, presence: 'all' }, { type: 'query', metatype: ListHyperVVmsQueryDto })).resolves.toBeDefined();
    await expect(pipe.transform({ presence: 'gone' }, { type: 'query', metatype: ListHyperVVmsQueryDto })).rejects.toBeInstanceOf(BadRequestException);
    await expect(body(DiscoverHyperVDto, { migrationProjectId: PROJECT, host: '10.0.0.1', credentialId: CRED, ignoreSslErrors: true })).resolves.toBeDefined();
    await expect(body(DiscoverHyperVDto, { migrationProjectId: PROJECT, host: '10.0.0.1', credentialId: CRED, username: 'u', password: 'p' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
