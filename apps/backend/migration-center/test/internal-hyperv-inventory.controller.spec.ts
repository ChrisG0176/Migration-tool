// M1-06: internal inventory snapshots for planners — HMAC-only (@InternalRoute), no @Roles,
// mounted at internal/inventory/hyperv (→ /migration-center/internal/inventory/hyperv/...).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY, IS_PUBLIC_KEY } from '@pwt-ms/auth-guard';
import { IS_INTERNAL_ROUTE_KEY } from '@pwt-ms/internal-auth';
import { InternalHyperVInventoryController } from '../src/hyperv-inventory/internal-hyperv-inventory.controller';
import { FAKE_SECRET, fixtureResult, makeHarness } from './helpers/hyperv-harness';

describe('InternalHyperVInventoryController (M1-06)', () => {
  const reflector = new Reflector();
  const proto = InternalHyperVInventoryController.prototype as unknown as Record<string, object>;

  it('is an @InternalRoute controller at internal/inventory/hyperv without roles or @Public', () => {
    expect(Reflect.getMetadata(PATH_METADATA, InternalHyperVInventoryController)).toBe('internal/inventory/hyperv');
    expect(reflector.get(IS_INTERNAL_ROUTE_KEY, InternalHyperVInventoryController)).toBe(true);
    expect(reflector.get(ROLES_KEY, InternalHyperVInventoryController)).toBeUndefined();
    expect(reflector.get(IS_PUBLIC_KEY, InternalHyperVInventoryController)).toBeUndefined();
    for (const [name, path] of [['getHost', 'hosts/:id'], ['getVm', 'vms/:id']]) {
      expect(Reflect.getMetadata(METHOD_METADATA, proto[name])).toBe(RequestMethod.GET);
      expect(Reflect.getMetadata(PATH_METADATA, proto[name])).toBe(path);
      expect(reflector.get(ROLES_KEY, proto[name] as never)).toBeUndefined();
    }
  });

  it('returns host and VM snapshots (with disks/NICs/firmware, no secrets)', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register();
    await h.discover(host.id);
    const controller = new InternalHyperVInventoryController(h.service);
    const hostSnap = await controller.getHost(host.id);
    expect(hostSnap).toMatchObject({ host: { id: host.id }, capturedAt: expect.anything() });
    expect(hostSnap.vms).toHaveLength(6);
    const vmSnap = await controller.getVm(hostSnap.vms[0].id);
    expect(vmSnap.vm).toMatchObject({ id: hostSnap.vms[0].id, firmware: expect.any(Object), disks: expect.any(Array), nics: expect.any(Array) });
    expect(JSON.stringify([hostSnap, vmSnap])).not.toContain(FAKE_SECRET);
  });

  it('forwards an internal tenant scope to both snapshot lookups', async () => {
    const service = {
      getHostSnapshot: jest.fn().mockResolvedValue({ host: { id: 'host-1' }, vms: [], switches: [] }),
      getVmSnapshot: jest.fn().mockResolvedValue({ vm: { id: 'vm-1' }, host: { id: 'host-1' } }),
    };
    const controller = new InternalHyperVInventoryController(service as never);

    await controller.getHost('host-1', 'tenant-a');
    await controller.getVm('vm-1', 'tenant-a');

    expect(service.getHostSnapshot).toHaveBeenCalledWith('host-1', 'tenant-a');
    expect(service.getVmSnapshot).toHaveBeenCalledWith('vm-1', 'tenant-a');
  });
});
