/**
 * Builds HyperVInventoryService against the in-memory DB, a recording Bull queue, a fake
 * CredentialsService (metadata + in-process resolve) and a recording AuditService (M1-06 tests).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import type { HyperVDiscoveryResultV1 } from '@pwt-ms/types';
import { HyperVInventoryService } from '../../src/hyperv-inventory/hyperv-inventory.service';
import { HyperVHostEntity } from '../../src/hyperv-inventory/entities/hyperv-host.entity';
import { HyperVVMEntity } from '../../src/hyperv-inventory/entities/hyperv-vm.entity';
import { HyperVClusterEntity } from '../../src/hyperv-inventory/entities/hyperv-cluster.entity';
import { HyperVSwitchEntity } from '../../src/hyperv-inventory/entities/hyperv-switch.entity';
import { HyperVVmDiskEntity } from '../../src/hyperv-inventory/entities/hyperv-vm-disk.entity';
import { HyperVVmNicEntity } from '../../src/hyperv-inventory/entities/hyperv-vm-nic.entity';
import { HyperVDiscoveryRunEntity } from '../../src/hyperv-inventory/entities/hyperv-discovery-run.entity';
import { InMemoryHyperVDb } from './in-memory-hyperv-db';

export const PROJECT_ID = '6f1c2b8e-1d7a-4c7e-9b1a-3e5f7a9c0d11';
export const CRED_ID = '0b6f6d3c-4f39-4a7e-9a55-2f4d8f0c1a11';
export const SSH_CRED_ID = '1c7e7e4d-5a4a-4b8f-8b66-3a5e9a1d2b22';
export const FAKE_SECRET = 'fake-only-Pa55word!';
export const USER = { sub: 'user-eng-1', preferred_username: 'eng', realm_access: { roles: ['engineer'] } };

export const FIXTURE_DIR = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'discovery-adapters', 'test', 'hyperv', 'fixtures');

/** The expected contract object of a SYNTHETIC adapter fixture (what HyperVAdapter.discover returns). */
export function fixtureResult(name: string): HyperVDiscoveryResultV1 {
  const fx = JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf-8')) as { expected: Omit<HyperVDiscoveryResultV1, 'rawOutputSha256'> };
  return { ...fx.expected, rawOutputSha256: 'a'.repeat(64) } as HyperVDiscoveryResultV1;
}

export interface FakeAdapter {
  discover: jest.Mock;
  testConnection: jest.Mock;
}

export function makeHarness(adapter: FakeAdapter | object = { discover: jest.fn(), testConnection: jest.fn() }) {
  const db = new InMemoryHyperVDb();
  db.credentialIds = new Set([CRED_ID, SSH_CRED_ID]);
  const queue = {
    add: jest.fn(async (_name: string, _data: unknown, opts?: { jobId?: string }) => ({ id: opts?.jobId ?? 'job-1' })),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const credentials = {
    get: jest.fn(async (id: string) => {
      if (id === CRED_ID) return { id, kind: 'winrm' };
      if (id === SSH_CRED_ID) return { id, kind: 'ssh-password' };
      throw new NotFoundException(`Credential ${id} not found`);
    }),
    resolveSecret: jest.fn(async (id: string) => {
      if (id !== CRED_ID) throw new NotFoundException(`Credential ${id} not found`);
      return { id, kind: 'winrm', username: 'svc-discovery', domain: 'LAB', secret: FAKE_SECRET };
    }),
  };
  const service = new HyperVInventoryService(
    db.repo(HyperVHostEntity) as never,
    db.repo(HyperVVMEntity) as never,
    db.repo(HyperVClusterEntity) as never,
    db.repo(HyperVSwitchEntity) as never,
    db.repo(HyperVVmDiskEntity) as never,
    db.repo(HyperVVmNicEntity) as never,
    db.repo(HyperVDiscoveryRunEntity) as never,
    queue as never,
    credentials as never,
    audit as never,
    adapter as never,
  );
  const register = (address = 'hv01.lab.local', extra: Record<string, unknown> = {}) =>
    service.registerHost({ migrationProjectId: PROJECT_ID, address, role: 'source', credentialId: CRED_ID, ...extra } as never, USER);
  /** Queue + run one discovery (what the worker does with the job). */
  const discover = async (hostId: string) => {
    const { runId } = await service.enqueueDiscovery(hostId, 'manual', USER);
    return service.runDiscovery(runId);
  };
  const auditActions = () => audit.record.mock.calls.map((c) => `${c[0].action}:${c[0].outcome}`);
  return { db, queue, audit, credentials, service, adapter: adapter as FakeAdapter, register, discover, auditActions };
}
