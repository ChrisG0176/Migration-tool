// M2-05: internal physical server snapshot for P2V planners (M5) — HMAC-only (@InternalRoute), no @Roles,
// mounted at internal/inventory/physical (→ /migration-center/internal/inventory/physical/servers/:id).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY, IS_PUBLIC_KEY } from '@pwt-ms/auth-guard';
import { IS_INTERNAL_ROUTE_KEY } from '@pwt-ms/internal-auth';
import { InternalStandaloneInventoryController } from '../src/standalone-inventory/internal-standalone-inventory.controller';
import { FAKE_SECRET, makeResult, makeStandaloneHarness } from './helpers/standalone-harness';

describe('InternalStandaloneInventoryController (M2-05)', () => {
  const reflector = new Reflector();
  const proto = InternalStandaloneInventoryController.prototype as unknown as Record<string, object>;

  it('is an @InternalRoute controller at internal/inventory/physical without roles or @Public', () => {
    expect(Reflect.getMetadata(PATH_METADATA, InternalStandaloneInventoryController)).toBe('internal/inventory/physical');
    expect(reflector.get(IS_INTERNAL_ROUTE_KEY, InternalStandaloneInventoryController)).toBe(true);
    expect(reflector.get(ROLES_KEY, InternalStandaloneInventoryController)).toBeUndefined();
    expect(reflector.get(IS_PUBLIC_KEY, InternalStandaloneInventoryController)).toBeUndefined();
    expect(Reflect.getMetadata(METHOD_METADATA, proto.getServer)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.getServer)).toBe('servers/:id');
    expect(reflector.get(ROLES_KEY, proto.getServer as never)).toBeUndefined();
  });

  it('returns the server snapshot with inventory and findings, no secrets', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    await h.discover(s.id);
    const snap = await new InternalStandaloneInventoryController(h.service).getServer(s.id);
    expect(snap).toMatchObject({ capturedAt: expect.anything(), server: { id: s.id, lastRunId: expect.any(String), connectionStatus: 'ok' } });
    expect(Array.isArray(snap.server.findings)).toBe(true);
    expect(snap.server.inventory!.disks).toHaveLength(2);
    expect(JSON.stringify(snap)).not.toContain(FAKE_SECRET);
  });

  it('forwards an internal tenant scope to the snapshot lookup', async () => {
    const service = { getServerSnapshot: jest.fn().mockResolvedValue({ server: { id: 'server-1' } }) };
    const controller = new InternalStandaloneInventoryController(service as never);

    await controller.getServer('server-1', 'tenant-a');

    expect(service.getServerSnapshot).toHaveBeenCalledWith('server-1', 'tenant-a');
  });
});
