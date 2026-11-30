/**
 * Builds StandaloneInventoryService against the in-memory DB, a recording Bull queue, a fake
 * CredentialsService (metadata + in-process resolve honouring allowedKinds), a recording
 * AuditService and an injectable adapter factory (M2-05 tests). All values are SYNTHETIC.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PhysicalDiscoveryResultV1, PhysicalDiscoveryWarning, PhysicalOsFamily } from '@pwt-ms/types';
import { StandaloneInventoryService } from '../../src/standalone-inventory/standalone-inventory.service';
import { StandaloneServerEntity } from '../../src/standalone-inventory/entities/standalone-server.entity';
import { StandaloneDiscoveryRunEntity } from '../../src/standalone-inventory/entities/standalone-discovery-run.entity';
import type { PhysicalAdapterFactory } from '../../src/standalone-inventory/standalone-inventory.constants';
import { InMemoryStandaloneDb } from './standalone-in-memory-db';

export const PROJECT_ID = '7a2d3c9f-2e8b-4d8f-8c2b-4f6a8b0d1e22';
export const WIN_CRED = '2d8f8f5e-6b5b-4c9a-9c77-4b6f0b2e3c33';
export const SSH_CRED = '3e9a9a6f-7c6c-4dab-8d88-5c7a1c3f4d44';
export const KEY_CRED = '4fab0b70-8d7d-4ebc-9e99-6d8b2d4a5e55';
export const FAKE_SECRET = 'fake-only-Ph75-Pa55word!';
export const FAKE_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nZmFrZS1vbmx5LWtleQ==\n-----END OPENSSH PRIVATE KEY-----';
export const FAKE_PASSPHRASE = 'fake-only-passphrase';
export const ENGINEER = { sub: 'user-eng-1', preferred_username: 'eng', realm_access: { roles: ['engineer'] } };
export const ADMIN = { sub: 'user-adm-1', preferred_username: 'adm', realm_access: { roles: ['admin'] } };

const GiB = 1024 ** 3;

/** A minimal, SYNTHETIC contract object; override any section. */
export function makeResult(family: PhysicalOsFamily, over: Partial<PhysicalDiscoveryResultV1> = {}): PhysicalDiscoveryResultV1 {
  const win = family === 'windows';
  return {
    schemaVersion: 1,
    scriptVersion: win ? 'windows-inventory/2026-11-19.1' : 'linux-inventory/2026-11-19.1',
    os: {
      family,
      name: win ? 'Microsoft Windows Server 2022 Standard' : 'Red Hat Enterprise Linux 9.4 (Plow)',
      version: win ? '10.0.20348' : '9.4',
      build: win ? '20348.2340' : null,
      distributionId: win ? null : 'rhel',
      kernelVersion: win ? null : '5.14.0-427.13.1.el9_4.x86_64',
      hostname: win ? 'SRV-WIN01' : 'srv-lnx01',
      fqdn: win ? 'srv-win01.corp.example.test' : 'srv-lnx01.lab.example.test',
      domain: win ? 'corp.example.test' : null,
      domainJoined: win ? true : false,
      lastBootAt: '2026-11-01T08:00:00Z',
      installedAt: null,
    },
    hardware: {
      manufacturer: 'Fabrikam Servers Inc.', model: 'FS-1100 Gen10', serialNumber: 'SYNTH-0001', isVirtual: false, virtualPlatform: null,
      cpuModel: 'Synthetic CPU 2.4GHz', cpuSockets: 1, cpuCores: 8, cpuLogicalProcessors: 16, memoryBytes: 32 * GiB, architecture: 'x64',
    },
    firmware: { bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0' },
    disks: [
      {
        key: 'disk:serial:SYNTH-D0', number: win ? 0 : null, devicePath: win ? '\\\\.\\PHYSICALDRIVE0' : '/dev/sda', model: 'Synthetic SSD',
        serialNumber: 'SYNTH-D0', busType: 'SATA', sizeBytes: 480 * GiB, partitionStyle: 'gpt', isBoot: true, isSystem: true,
        isDynamic: false, isRemote: false, partitions: [],
      },
      {
        key: 'disk:serial:SYNTH-D1', number: win ? 1 : null, devicePath: win ? '\\\\.\\PHYSICALDRIVE1' : '/dev/sdb', model: 'Synthetic HDD',
        serialNumber: 'SYNTH-D1', busType: 'SAS', sizeBytes: 1024 * GiB, partitionStyle: 'gpt', isBoot: false, isSystem: false,
        isDynamic: false, isRemote: false, partitions: [],
      },
    ],
    volumes: [],
    lvm: win ? null : { volumeGroups: [], logicalVolumes: [] },
    softwareRaid: [],
    storageControllers: [],
    nics: [
      {
        name: 'eth0', description: 'Synthetic NIC', macAddress: '00:15:5d:00:00:01',
        ipAddresses: [{ address: '10.20.0.15', prefixLength: 24 }, { address: 'fe80::1', prefixLength: 64 }],
        gateways: ['10.20.0.1'], dnsServers: ['10.20.0.2'], dhcpEnabled: false, speedMbps: 10000, connected: true, driver: null, vlanId: null,
      },
      {
        name: 'eth1', description: 'Synthetic NIC 2', macAddress: null, ipAddresses: [], gateways: [], dnsServers: [],
        dhcpEnabled: null, speedMbps: null, connected: false, driver: null, vlanId: null,
      },
    ],
    services: [],
    installedFeatures: win ? [] : null,
    hypervGuestSupport: win ? null : { modulesLoaded: [], modulesAvailable: ['hv_vmbus', 'hv_storvsc', 'hv_netvsc'] },
    utilisation: null,
    collectedAs: { user: win ? 'CORP\\svc-inventory' : 'svc-inventory', elevated: true },
    warnings: [],
    rawOutputSha256: 'b'.repeat(64),
    ...over,
  };
}

export const warning = (reason: PhysicalDiscoveryWarning['reason'], section = 'firmware'): PhysicalDiscoveryWarning => ({
  section, ref: null, reason, message: `${section}: ${reason}`,
});

export interface FakeAdapterHandle {
  factory: { windows: jest.Mock; linux: jest.Mock };
  /** What the next adapter built by the factory does. */
  discover: jest.Mock;
  testConnection: jest.Mock;
  /** lastHostKeyFingerprint the next Linux adapter reports after discover(). */
  hostKey: { value: string | null };
}

export function fakeAdapters(): FakeAdapterHandle {
  const discover = jest.fn();
  const testConnection = jest.fn();
  const hostKey = { value: null as string | null };
  const build = () => ({ discover, testConnection, get lastHostKeyFingerprint() { return hostKey.value; } });
  return { factory: { windows: jest.fn(build), linux: jest.fn(build) }, discover, testConnection, hostKey };
}

export function makeStandaloneHarness(adapters: PhysicalAdapterFactory | FakeAdapterHandle = fakeAdapters()) {
  const db = new InMemoryStandaloneDb();
  db.credentialIds = new Set([WIN_CRED, SSH_CRED, KEY_CRED]);
  const queue = { add: jest.fn(async (_name: string, _data: unknown, opts?: { jobId?: string }) => ({ id: opts?.jobId ?? 'job-1' })) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const KINDS: Record<string, 'winrm' | 'ssh-password' | 'ssh-key'> = { [WIN_CRED]: 'winrm', [SSH_CRED]: 'ssh-password', [KEY_CRED]: 'ssh-key' };
  /** Password used by the fake resolve (tests switch it to simulate a wrong password). */
  const current = { secret: FAKE_SECRET };
  const credentials = {
    current,
    get: jest.fn(async (id: string) => {
      if (!KINDS[id]) throw new NotFoundException(`Credential ${id} not found`);
      return { id, kind: KINDS[id] };
    }),
    resolveSecret: jest.fn(async (id: string, _ctx: unknown, allowed?: readonly string[]) => {
      const kind = KINDS[id];
      if (!kind) throw new NotFoundException(`Credential ${id} not found`);
      if (allowed && !allowed.includes(kind)) throw new BadRequestException(`Credential ${id} has kind ${kind}`);
      if (kind === 'winrm') return { id, kind, username: 'svc-inventory', domain: 'CORP', secret: current.secret };
      if (kind === 'ssh-key') return { id, kind, username: 'svc-inventory', domain: null, secret: FAKE_KEY, passphrase: FAKE_PASSPHRASE };
      return { id, kind, username: 'svc-inventory', domain: null, secret: current.secret };
    }),
  };
  const factory = 'factory' in adapters ? adapters.factory : adapters;
  const service = new StandaloneInventoryService(
    db.repo(StandaloneServerEntity) as never,
    db.repo(StandaloneDiscoveryRunEntity) as never,
    queue as never,
    credentials as never,
    audit as never,
    factory as never,
  );
  const register = (osFamily: PhysicalOsFamily = 'windows', address = osFamily === 'windows' ? 'srv-win01.corp.example.test' : '10.20.30.40', extra: Record<string, unknown> = {}) =>
    service.registerServer({ migrationProjectId: PROJECT_ID, address, osFamily, credentialId: osFamily === 'windows' ? WIN_CRED : SSH_CRED, ...extra } as never, ENGINEER);
  /** Queue + run one discovery (what the worker does with the job). */
  const discover = async (serverId: string) => {
    const { runId } = await service.enqueueDiscovery(serverId, 'manual', ENGINEER);
    return service.runDiscovery(runId);
  };
  const auditActions = () => audit.record.mock.calls.map((c) => `${c[0].action}:${c[0].outcome}`);
  const auditCalls = (action: string) => audit.record.mock.calls.map((c) => c[0]).filter((e) => e.action === action);
  return {
    db, queue, audit, credentials, service, register, discover, auditActions, auditCalls,
    adapters: ('factory' in adapters ? adapters : undefined) as FakeAdapterHandle,
  };
}
