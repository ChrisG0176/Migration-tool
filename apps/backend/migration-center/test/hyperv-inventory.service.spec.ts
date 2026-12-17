// M1-06: HyperVInventoryService — registration, runs, stable sync (ADR-012), failure semantics.
// In-memory DB with real constraint/cascade/rollback behaviour; the adapter is a stub returning
// the SYNTHETIC adapter fixtures' contract objects (the e2e spec uses the real adapter).
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
// The package index also loads the vCenter adapter (node-fetch is ESM-only); use the real Hyper-V modules.
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/hyperv.adapter'),
}));

import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { HyperVDiscoveryResultV1 } from '@pwt-ms/types';
import { sanitizeErrorMessage } from '../src/hyperv-inventory/hyperv-inventory.service';
import { connectionStatusFor, defaultWinRmPort } from '../src/hyperv-inventory/hyperv-inventory.constants';
import { CRED_ID, FAKE_SECRET, PROJECT_ID, SSH_CRED_ID, USER, fixtureResult, makeHarness } from './helpers/hyperv-harness';

const typedError = (errorType: string, message: string) => Object.assign(new Error(message), { errorType });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Inventory tables + the host's inventory columns (everything a failed run must not touch). */
function inventorySnapshot(h: ReturnType<typeof makeHarness>) {
  const host = h.db.rows('hosts')[0];
  const { connectionStatus, lastErrorType, lastErrorMessage, lastAttemptAt, updatedAt, ...hostInventory } = host;
  void connectionStatus; void lastErrorType; void lastErrorMessage; void lastAttemptAt; void updatedAt;
  return clone({ hostInventory, vms: h.db.rows('vms'), switches: h.db.rows('switches'), disks: h.db.rows('disks'), nics: h.db.rows('nics') });
}

describe('HyperVInventoryService — host registration', () => {
  it.each(['169.254.169.254', '0.0.0.0', 'localhost'])('rejects unsafe target %s before credential resolution or persistence', async (address) => {
    const h = makeHarness();
    await expect(h.register(address)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.credentials.get).not.toHaveBeenCalled();
    expect(h.db.rows('hosts')).toHaveLength(0);
  });

  it('registers with defaults https/5986/verifyCert=true, status unknown, no discoveredAt; audited', async () => {
    const h = makeHarness();
    const host = await h.register();
    expect(host).toMatchObject({
      migrationProjectId: PROJECT_ID, address: 'hv01.lab.local', role: 'source', credentialId: CRED_ID,
      winrmScheme: 'https', winrmPort: 5986, verifyCert: true, connectionStatus: 'unknown',
      discoveredAt: null, lastSuccessAt: null, hostname: null, capabilities: {}, storagePools: [],
      vmCount: 0, runningVmCount: 0,
    });
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({
      action: 'hyperv.host.register', outcome: 'success', actor: expect.objectContaining({ id: USER.sub }),
      target: { type: 'hyperv-host', id: host.id },
    }));
    expect(JSON.stringify(host)).not.toContain(FAKE_SECRET);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled(); // metadata check only
  });

  it('http defaults to port 5985; explicit port and verifyCert are kept', async () => {
    const h = makeHarness();
    expect(await h.register('a.lab', { winrmScheme: 'http' })).toMatchObject({ winrmScheme: 'http', winrmPort: 5985 });
    expect(await h.register('b.lab', { winrmPort: 15986, verifyCert: false })).toMatchObject({ winrmScheme: 'https', winrmPort: 15986, verifyCert: false });
    expect(defaultWinRmPort('https')).toBe(5986);
  });

  it('duplicate address in the project (case-insensitive) → 409, audited; other project is fine', async () => {
    const h = makeHarness();
    await h.register('HV01.Lab.Local');
    await expect(h.register('hv01.lab.local')).rejects.toBeInstanceOf(ConflictException);
    expect(h.auditActions()).toContain('hyperv.host.register:failure');
    await expect(h.service.registerHost({ migrationProjectId: '7a1c2b8e-1d7a-4c7e-9b1a-3e5f7a9c0d12', address: 'hv01.lab.local', role: 'target', credentialId: CRED_ID }, USER)).resolves.toBeDefined();
  });

  it('Postgres 23505 from the expression index (race) → 409; 23503 → 400; other errors → 503 without driver text', async () => {
    const h = makeHarness();
    h.db.failOn('hosts', 'insert', Object.assign(new Error('duplicate key … lower(address) … secret params'), { driverError: { code: '23505' } }));
    await expect(h.register()).rejects.toBeInstanceOf(ConflictException);
    h.db.credentialIds = new Set([]);
    await expect(h.register('x.lab')).rejects.toBeInstanceOf(BadRequestException);
    h.db.credentialIds = null;
    h.db.failOn('hosts', 'insert', new Error('connection reset with bound params'));
    const err = await h.register('y.lab').catch((e: Error) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as Error).message).not.toContain('bound params');
  });

  it('credential must exist (404) and be of kind winrm (400)', async () => {
    const h = makeHarness();
    await expect(h.register('a', { credentialId: SSH_CRED_ID })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.register('b', { credentialId: '9d9d9d9d-9d9d-4d9d-8d9d-9d9d9d9d9d9d' })).rejects.toBeInstanceOf(NotFoundException);
    expect(h.db.rows('hosts')).toHaveLength(0);
  });

  it('update: scheme change follows the default port, connection change resets status, credential kind checked, duplicate → 409', async () => {
    const h = makeHarness();
    const a = await h.register('a.lab');
    await h.register('b.lab');
    h.db.tables.hosts.get(a.id)!.connectionStatus = 'auth-failed';
    const u = await h.service.updateHost(a.id, { winrmScheme: 'http' }, USER);
    expect(u).toMatchObject({ winrmScheme: 'http', winrmPort: 5985, connectionStatus: 'unknown' });
    const custom = await h.service.updateHost(a.id, { winrmPort: 1234 }, USER);
    expect(custom.winrmPort).toBe(1234);
    expect((await h.service.updateHost(a.id, { winrmScheme: 'https' }, USER)).winrmPort).toBe(1234);
    expect((await h.service.updateHost(a.id, { role: 'both' }, USER)).role).toBe('both');
    await expect(h.service.updateHost(a.id, { address: 'B.LAB' }, USER)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.updateHost(a.id, { credentialId: SSH_CRED_ID }, USER)).rejects.toBeInstanceOf(BadRequestException);
    expect(await h.service.updateHost(a.id, {}, USER)).toMatchObject({ id: a.id });
    expect((await h.service.updateHost(a.id, { address: 'a2.lab', verifyCert: false }, USER))).toMatchObject({ address: 'a2.lab', verifyCert: false });
    await expect(h.service.updateHost('00000000-0000-4000-8000-000000000000', {}, USER)).rejects.toBeInstanceOf(NotFoundException);
    h.db.failOn('hosts', 'update', Object.assign(new Error('dup'), { code: '23505' }));
    await expect(h.service.updateHost(a.id, { address: 'a3.lab' }, USER)).rejects.toBeInstanceOf(ConflictException);
  });

  it('delete removes the host and its inventory (cascade) only; audited; unknown → 404', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register();
    await h.discover(host.id);
    expect(h.db.rows('vms')).toHaveLength(6);
    await h.service.deleteHost(host.id, USER);
    for (const t of ['hosts', 'vms', 'switches', 'disks', 'nics', 'runs'] as const) expect(h.db.rows(t)).toHaveLength(0);
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'hyperv.host.delete', outcome: 'success', details: expect.objectContaining({ scope: 'inventory-only', inventoryVmRowsRemoved: 6 }) }));
    await expect(h.service.deleteHost(host.id, USER)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.auditActions()).toContain('hyperv.host.delete:failure');
    // The adapter has no write path at all: nothing but discover() was ever called on it.
    expect(Object.keys(h.adapter)).toEqual(['discover', 'testConnection']);
  });

  it('delete maps an FK violation to 409', async () => {
    const h = makeHarness();
    const host = await h.register();
    h.db.failOn('hosts', 'delete', Object.assign(new Error('fk'), { driverError: { code: '23503' } }));
    await expect(h.service.deleteHost(host.id, USER)).rejects.toBeInstanceOf(ConflictException);
    h.db.failOn('hosts', 'delete', new Error('other'));
    await expect(h.service.deleteHost(host.id, USER)).rejects.toThrow('other');
  });

  it('listHosts / getHost', async () => {
    const h = makeHarness();
    const host = await h.register();
    expect(await h.service.listHosts(PROJECT_ID)).toHaveLength(1);
    expect(await h.service.listHosts()).toHaveLength(1);
    expect(await h.service.listHosts('7a1c2b8e-1d7a-4c7e-9b1a-3e5f7a9c0d12')).toHaveLength(0);
    expect((await h.service.getHost(host.id)).id).toBe(host.id);
  });
});

describe('HyperVInventoryService — queued discovery', () => {
  it('creates a queued run and enqueues ONLY {runId, hostId} (no secret, no host settings); one attempt', async () => {
    const h = makeHarness();
    const host = await h.register();
    const { runId } = await h.service.enqueueDiscovery(host.id, 'manual', USER);
    expect(h.queue.add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = h.queue.add.mock.calls[0];
    expect(name).toBe('discover-host');
    expect(data).toEqual({ runId, hostId: host.id });
    expect(opts).toMatchObject({ jobId: runId, attempts: 1, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
    expect(JSON.stringify(data)).not.toMatch(/password|secret|username|domain|credential|address/i);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled();
    expect(await h.service.getRun(runId)).toMatchObject({ status: 'queued', trigger: 'manual', actorId: USER.sub, hostId: host.id, migrationProjectId: PROJECT_ID });
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'hyperv.discovery.start', actor: expect.objectContaining({ id: USER.sub }), details: expect.objectContaining({ runId, trigger: 'manual' }) }));
  });

  it('scopes discovery-run reads and worker loads to the persisted tenant', async () => {
    const h = makeHarness();
    const host = await h.register('tenant-a-hv.lab');
    h.db.tables.hosts.get(host.id)!.tenantId = 'tenant-a';
    const { runId } = await h.service.enqueueDiscovery(host.id, 'manual', USER);
    h.db.tables.runs.get(runId)!.tenantId = 'tenant-a';

    expect(await h.service.getRun(runId, 'tenant-a')).toMatchObject({ id: runId });
    await expect(h.service.getRun(runId, 'tenant-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(await h.service.runDiscovery(runId, 'tenant-b')).toBeNull();
  });

  it('host without credential → 400, no run; unknown host → 404', async () => {
    const h = makeHarness();
    const host = await h.register();
    h.db.tables.hosts.get(host.id)!.credentialId = null;
    await expect(h.service.enqueueDiscovery(host.id, 'manual', USER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.enqueueDiscovery('00000000-0000-4000-8000-000000000000', 'manual', USER)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.db.rows('runs')).toHaveLength(0);
  });

  it('queue down → 503 and the run is marked failed (audited)', async () => {
    const h = makeHarness();
    const host = await h.register();
    h.queue.add.mockRejectedValueOnce(new Error('ECONNREFUSED redis'));
    await expect(h.service.enqueueDiscovery(host.id, 'manual', USER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(h.db.rows('runs')[0]).toMatchObject({ status: 'failed', errorType: 'unknown' });
    expect(h.auditActions()).toContain('hyperv.discovery.finish:failure');
  });

  it('worker: resolves the secret in-process (purpose hyperv-discovery) and connects with the host settings from the DB', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register('10.0.0.11', { winrmScheme: 'http', verifyCert: false });
    await h.discover(host.id);
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(CRED_ID, expect.objectContaining({ purpose: 'hyperv-discovery' }), ['winrm']);
    const [address, creds] = h.adapter.discover.mock.calls[0];
    expect(address).toBe('10.0.0.11');
    expect(creds).toMatchObject({ username: 'svc-discovery', domain: 'LAB', winrmScheme: 'http', winrmPort: 5985, verifyCert: false });
    expect(creds.password).toBe(''); // reference dropped after the call
    expect(h.db.rows('hosts')[0].ipAddress).toBe('10.0.0.11');
  });
});

describe('HyperVInventoryService — sync semantics (ADR-012)', () => {
  it('persists host tenant ownership on every Hyper-V inventory child row', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register('tenant-a-hv.lab');
    h.db.tables.hosts.get(host.id)!.tenantId = 'tenant-a';

    await h.discover(host.id);

    for (const table of ['vms', 'switches', 'disks', 'nics'] as const) {
      expect(h.db.rows(table).every((row) => row.tenantId === 'tenant-a')).toBe(true);
    }
  });

  it('first discovery persists host inventory, capabilities, storage, switches, VMs, disks, NICs; run partial (warnings)', async () => {
    const result = fixtureResult('standalone-2022-local');
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(result), testConnection: jest.fn() });
    const host = await h.register();
    const run = await h.discover(host.id);

    expect(run).toMatchObject({
      status: 'partial', vmCount: 6, scriptVersion: result.scriptVersion, schemaVersion: 1, rawOutputSha256: result.rawOutputSha256,
      errorType: null, warnings: result.warnings,
    });
    expect(run!.durationMs).toEqual(expect.any(Number));
    const stored = await h.service.getHost(host.id);
    expect(stored).toMatchObject({
      hostname: 'hv01', osVersion: result.host.osCaption, osBuild: result.host.osBuild, cpuModel: result.host.cpuModel,
      totalRamGb: result.host.totalRamGb, capabilities: result.host.capabilities, storagePools: result.host.storage,
      connectionStatus: 'ok', lastErrorType: null, lastRunId: run!.id, totalVMs: 6, runningVMs: 4,
    });
    expect(Object.prototype.toString.call(stored.discoveredAt)).toBe('[object Date]');
    expect(stored).toMatchObject({ vmCount: 6, runningVmCount: 4 }); // computed from hyperv_vms
    expect(stored.lastSuccessAt).toEqual(stored.discoveredAt);
    expect((await h.service.listSwitches(host.id)).map((s) => s.name).sort()).toEqual(['vSwitch-Internal', 'vSwitch-Isolated', 'vSwitch-LAN']);
    expect(h.db.rows('disks')).toHaveLength(8);
    expect(h.db.rows('nics')).toHaveLength(6);

    const vms = await h.service.listVms({ hostId: host.id });
    expect(vms).toHaveLength(6);
    // List items: disk aggregates, no disks[]/nics[] (M1-07 decision).
    const byName = new Map(vms.map((v) => [v.vmName, v]));
    expect(byName.get('sql01')).toMatchObject({ diskCount: 2, totalDiskVirtualGb: 580 });
    expect(byName.get('file01')).toMatchObject({ diskCount: 2, totalDiskVirtualGb: null }); // one size unknown
    expect(byName.get('app01')).toMatchObject({ diskCount: 1, totalDiskVirtualGb: 127 });
    for (const v of vms) expect(v).not.toHaveProperty('disks');
    for (const v of vms) expect(v).toMatchObject({ presence: 'present', lastRunId: run!.id, migrationProjectId: PROJECT_ID });
    const web01 = result.vms.find((v) => v.vmName === 'web01')!;
    const detail = await h.service.getVm(vms.find((v) => v.vmName === 'web01')!.id);
    expect(detail).toMatchObject({
      vmId: web01.vmId, state: web01.state, firmware: web01.firmware, configurationVersion: web01.configurationVersion,
      memoryMinimumGb: web01.memoryMinimumGb, memoryMaximumGb: web01.memoryMaximumGb, uptimeSeconds: web01.uptimeSeconds,
      checkpointCount: web01.checkpointCount, guestOsName: web01.guestOsName, guestOsVersion: web01.guestOsVersion,
      replicationState: web01.replicationState, dynamicMemoryEnabled: web01.dynamicMemoryEnabled, generation: 'gen2',
    });
    expect(detail.disks.map(({ id, ...d }) => (void id, d))).toEqual(web01.disks);
    expect(detail.nics.map(({ id, ...n }) => (void id, n))).toEqual(web01.nics);
    expect(h.auditActions()).toEqual(['hyperv.host.register:success', 'hyperv.discovery.start:success', 'hyperv.discovery.finish:success']);
  });

  it('re-discovery keeps VM row ids; a vanished VM becomes missing (never deleted); child rows replaced; vanished switch deleted', async () => {
    const first = fixtureResult('standalone-2022-local');
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(first), testConnection: jest.fn() });
    const host = await h.register();
    const run1 = await h.discover(host.id);
    const idsBefore = new Map(h.db.rows('vms').map((v) => [v.vmId, v.id]));
    const diskIdsBefore = h.db.rows('disks').map((d) => d.id);
    const legacySeen = h.db.rows('vms').find((v) => v.vmName === 'legacy01')!.lastSeenAt;

    const second: HyperVDiscoveryResultV1 = clone(first);
    second.vms = second.vms.filter((v) => v.vmName !== 'legacy01');
    second.vms[0].vmId = second.vms[0].vmId.toUpperCase(); // Hyper-V GUID casing must not create a new row
    second.vms[0].state = 'off';
    second.switches = second.switches.filter((s) => s.name !== 'vSwitch-Isolated');
    h.adapter.discover.mockResolvedValueOnce(second);
    const run2 = await h.discover(host.id);

    const after = h.db.rows('vms');
    expect(after).toHaveLength(6);
    for (const v of after) expect(v.id).toBe(idsBefore.get(v.vmId as string));
    const legacy = after.find((v) => v.vmName === 'legacy01')!;
    expect(legacy).toMatchObject({ presence: 'missing', lastRunId: run2!.id });
    expect(legacy.lastSeenAt).toEqual(legacySeen); // last time it was actually seen (run 1)
    // Two fake runs can share a millisecond timestamp; lastRunId is the stable
    // evidence that the present VM was observed in the second run.
    expect(after.find((v) => v.vmName === 'app01')!.lastRunId).toBe(run2!.id);
    expect(after.filter((v) => v.presence === 'present')).toHaveLength(5);
    expect(after.find((v) => v.vmName === 'app01')).toMatchObject({ state: 'off', vmId: first.vms[0].vmId.toLowerCase() });
    // Disk/NIC rows of present VMs are replaced (new ids); those of the missing VM stay.
    const disksAfter = h.db.rows('disks');
    expect(disksAfter).toHaveLength(8);
    expect(disksAfter.filter((d) => diskIdsBefore.includes(d.id)).map((d) => d.vmId)).toEqual([legacy.id]);
    expect((await h.service.listSwitches(host.id)).map((s) => s.name)).not.toContain('vSwitch-Isolated');
    expect(h.db.rows('switches').every((s) => s.lastRunId === run2!.id)).toBe(true);
    expect(run2).toMatchObject({ vmCount: 5 });
    expect(h.audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'hyperv.discovery.finish', details: expect.objectContaining({ vmsMarkedMissing: 1, vmsInserted: 0, vmsUpdated: 5, switchesDeleted: 1 }) }));

    // presence filter
    expect(await h.service.listVms({ hostId: host.id })).toHaveLength(5);
    expect(await h.service.getHost(host.id)).toMatchObject({ vmCount: 5, runningVmCount: 3 }); // app01 now off, legacy01 missing
    expect((await h.service.listHosts(PROJECT_ID))[0]).toMatchObject({ vmCount: 5, runningVmCount: 3 });
    expect((await h.service.listVms({ hostId: host.id, presence: 'missing' })).map((v) => v.vmName)).toEqual(['legacy01']);
    expect(await h.service.listVms({ migrationProjectId: PROJECT_ID, presence: 'all' })).toHaveLength(6);
    await expect(h.service.listVms({})).rejects.toBeInstanceOf(BadRequestException);

    // The VM comes back → present again, same id.
    h.adapter.discover.mockResolvedValueOnce(first);
    await h.discover(host.id);
    expect(h.db.rows('vms').find((v) => v.vmName === 'legacy01')).toMatchObject({ id: legacy.id, presence: 'present' });
    void run1;
  });

  it('writes state/replicationState explicitly (incl. unknown) and checkpointCount null; run succeeded without warnings', async () => {
    const r = fixtureResult('cluster-node-2019-csv');
    r.warnings = [];
    r.vms[0].state = 'unknown';
    r.vms[0].replicationState = 'unknown';
    r.vms[1].state = 'off';
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(r), testConnection: jest.fn() });
    const host = await h.register();
    const run = await h.discover(host.id);
    expect(run!.status).toBe('succeeded');
    const [dc01, ws12] = (await h.service.listVms({ hostId: host.id })).sort((a, b) => a.vmName.localeCompare(b.vmName));
    expect(dc01).toMatchObject({ state: 'unknown', replicationState: 'unknown', checkpointCount: 0 });
    expect(ws12).toMatchObject({ state: 'off', replicationState: 'replica', checkpointCount: null });
    expect((await h.service.getHost(host.id)).clusterName).toBe('HVCLUSTER01');
  });

  it('null memoryAssignedGb is stored as null (never an invented 0), no extra warning', async () => {
    const r = fixtureResult('cluster-node-2019-csv');
    r.warnings = [];
    r.vms[0].memoryAssignedGb = null;
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(r), testConnection: jest.fn() });
    const run = await h.discover((await h.register()).id);
    expect(run).toMatchObject({ status: 'succeeded', warnings: [] });
    expect(h.db.rows('vms').find((v) => v.vmName === 'dc01')!.memoryAssignedGb).toBeNull();
    expect((await h.service.listVms({ migrationProjectId: PROJECT_ID })).find((v) => v.vmName === 'dc01')!.memoryAssignedGb).toBeNull();
  });

  it('duplicate VMIds / switch names in a result are collapsed with a warning', async () => {
    const r = fixtureResult('cluster-node-2019-csv');
    r.warnings = [];
    r.vms.push(clone(r.vms[0]));
    r.switches.push(clone(r.switches[0]));
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(r), testConnection: jest.fn() });
    const run = await h.discover((await h.register()).id);
    expect(h.db.rows('vms')).toHaveLength(2);
    expect(h.db.rows('switches')).toHaveLength(1);
    expect(run!.warnings).toHaveLength(2);
  });

  it('host with no VMs and no switches (empty fixture)', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('workgroup-2019-smb-empty')), testConnection: jest.fn() });
    const host = await h.register();
    const run = await h.discover(host.id);
    expect(run).toMatchObject({ status: 'partial', vmCount: 0 });
    expect(await h.service.getHostSnapshot(host.id)).toMatchObject({ vms: [], switches: [], host: { hostname: 'hv-wg01' } });
  });
});

describe('HyperVInventoryService — failure leaves inventory untouched', () => {
  it.each([
    ['auth', 'auth-failed'],
    ['timeout', 'timeout'],
    ['connection', 'unreachable'],
    ['hyperv-role-missing', 'hyperv-role-missing'],
    ['remote-script', 'error'],
    ['parse', 'error'],
  ])('adapter errorType %s → run failed, host connectionStatus %s, inventory unchanged', async (errorType, status) => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register();
    await h.discover(host.id);
    const before = inventorySnapshot(h);

    h.adapter.discover.mockRejectedValueOnce(typedError(errorType, `boom for svc with ${FAKE_SECRET}\nsecond line`));
    const run = await h.discover(host.id);

    expect(run).toMatchObject({ status: 'failed', errorType });
    expect(run!.errorMessage).not.toContain(FAKE_SECRET);
    expect(run!.errorMessage).toContain('[REDACTED]');
    expect(run!.errorMessage).not.toContain('\n');
    expect(inventorySnapshot(h)).toEqual(before); // incl. discoveredAt, lastSuccessAt, lastRunId
    const stored = await h.service.getHost(host.id);
    expect(stored).toMatchObject({ connectionStatus: status, lastErrorType: errorType, lastErrorMessage: run!.errorMessage });
    expect(stored.lastAttemptAt).not.toEqual(before.hostInventory.lastSuccessAt);
    expect(h.auditActions().slice(-1)).toEqual(['hyperv.discovery.finish:failure']);
    expect(connectionStatusFor(errorType as never)).toBe(status);
  });

  it('first discovery fails → discoveredAt stays null; untyped error → errorType unknown / status error, generic message', async () => {
    const h = makeHarness({ discover: jest.fn().mockRejectedValue(new TypeError(`x ${FAKE_SECRET}`)), testConnection: jest.fn() });
    const host = await h.register();
    const run = await h.discover(host.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: 'Unexpected discovery error (TypeError)' });
    expect(await h.service.getHost(host.id)).toMatchObject({ discoveredAt: null, lastSuccessAt: null, connectionStatus: 'error', hostname: null });
    expect(h.db.rows('vms')).toHaveLength(0);
  });

  it('DB failure in the middle of the sync rolls back everything (host columns, switches, VMs) and fails the run', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register();
    await h.discover(host.id);
    const before = inventorySnapshot(h);
    const second = fixtureResult('standalone-2022-local');
    second.vms = second.vms.slice(1);
    h.adapter.discover.mockResolvedValueOnce(second);
    h.db.failOn('nics', 'insert', Object.assign(new Error('value too long, params: secret'), { code: '22001' }));
    const run = await h.discover(host.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: 'Inventory could not be stored; nothing was changed' });
    expect(inventorySnapshot(h)).toEqual(before);
    expect(h.db.rows('vms').every((v) => v.presence === 'present')).toBe(true);
  });

  it('credential resolution failure → failed run, no adapter call', async () => {
    const h = makeHarness({ discover: jest.fn(), testConnection: jest.fn() });
    const host = await h.register();
    h.credentials.resolveSecret.mockRejectedValueOnce(new BadRequestException('wrong kind'));
    expect(await h.discover(host.id)).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: expect.stringContaining('Credential could not be resolved') });
    h.credentials.resolveSecret.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'CredentialResolutionError' }));
    expect(await h.discover(host.id)).toMatchObject({ status: 'failed', errorMessage: 'Credential could not be resolved' });
    expect(h.adapter.discover).not.toHaveBeenCalled();
  });

  it('worker edge cases: unknown run → null; finished run ignored; host lost its credential → failed', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('workgroup-2019-smb-empty')), testConnection: jest.fn() });
    expect(await h.service.runDiscovery('00000000-0000-4000-8000-000000000000')).toBeNull();
    const host = await h.register();
    const done = await h.discover(host.id);
    expect(await h.service.runDiscovery(done!.id)).toMatchObject({ id: done!.id, status: 'partial' });
    expect(h.adapter.discover).toHaveBeenCalledTimes(1);
    const { runId } = await h.service.enqueueDiscovery(host.id, 'scheduled', 'system:scheduler');
    h.db.tables.hosts.get(host.id)!.credentialId = null;
    expect(await h.service.runDiscovery(runId)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('no credential') });
    // run whose host row vanished (should cascade in Postgres; defensive path)
    const { runId: r2 } = await (async () => { h.db.tables.hosts.get(host.id)!.credentialId = CRED_ID; return h.service.enqueueDiscovery(host.id, 'manual', USER); })();
    h.db.tables.hosts.delete(host.id);
    expect(await h.service.runDiscovery(r2)).toMatchObject({ status: 'failed', errorMessage: 'Host no longer exists' });
  });

  it('sanitizeErrorMessage redacts secrets, flattens and bounds the text', () => {
    expect(sanitizeErrorMessage(`a ${FAKE_SECRET} b\r\nc`, [FAKE_SECRET, undefined, 'x'])).toBe('a [REDACTED] b c');
    expect(sanitizeErrorMessage('y'.repeat(2000))).toHaveLength(1001);
  });
});

describe('HyperVInventoryService — test-connection (synchronous)', () => {
  it('ok → run test-connection succeeded, host ok; no secret in the response; inventory untouched', async () => {
    const h = makeHarness({ discover: jest.fn(), testConnection: jest.fn().mockResolvedValue({ ok: true, hostname: 'hv01', hypervVersion: '10.0.20348.1' }) });
    const host = await h.register();
    const res = await h.service.testConnection(host.id, USER);
    expect(res).toEqual({ ok: true, runId: expect.any(String), connectionStatus: 'ok', hostname: 'hv01', hypervVersion: '10.0.20348.1' });
    expect(await h.service.getRun(res.runId)).toMatchObject({ trigger: 'test-connection', status: 'succeeded', actorId: USER.sub });
    const stored = await h.service.getHost(host.id);
    expect(stored).toMatchObject({ connectionStatus: 'ok', discoveredAt: null, lastSuccessAt: null, hostname: null, lastRunId: null });
    expect(h.adapter.testConnection.mock.calls[0][2]).toEqual({ timeoutSeconds: 30, commandTimeoutSeconds: 30 });
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(CRED_ID, expect.objectContaining({ purpose: 'hyperv-test-connection' }), ['winrm']);
    expect(h.audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'hyperv.host.test-connection', outcome: 'success' }));
  });

  it('typed failure → mapped connectionStatus, message sanitised', async () => {
    const h = makeHarness({ discover: jest.fn(), testConnection: jest.fn().mockResolvedValue({ ok: false, errorType: 'auth', message: `401 for ${FAKE_SECRET}` }) });
    const host = await h.register();
    const res = await h.service.testConnection(host.id, USER);
    expect(res).toEqual({ ok: false, runId: expect.any(String), connectionStatus: 'auth-failed', errorType: 'auth', message: '401 for [REDACTED]' });
    expect(await h.service.getHost(host.id)).toMatchObject({ connectionStatus: 'auth-failed', lastErrorType: 'auth' });
    expect(await h.service.listRuns(host.id)).toEqual([expect.objectContaining({ status: 'failed', errorType: 'auth' })]);
  });

  it('hangs longer than the budget → timeout', async () => {
    const h = makeHarness({ discover: jest.fn(), testConnection: jest.fn(() => new Promise(() => undefined)) });
    h.service.testConnectionTimeoutMs = 20;
    const host = await h.register();
    expect(await h.service.testConnection(host.id, USER)).toMatchObject({ ok: false, errorType: 'timeout', connectionStatus: 'timeout' });
  });

  it('thrown adapter error and credential problems are reported, not thrown', async () => {
    const h = makeHarness({ discover: jest.fn(), testConnection: jest.fn().mockRejectedValue(typedError('connection', 'ECONNREFUSED')) });
    const host = await h.register();
    expect(await h.service.testConnection(host.id, USER)).toMatchObject({ ok: false, connectionStatus: 'unreachable' });
    h.credentials.resolveSecret.mockRejectedValueOnce(new NotFoundException('gone'));
    expect(await h.service.testConnection(host.id, USER)).toMatchObject({ ok: false, errorType: 'unknown', connectionStatus: 'error' });
  });
});

describe('HyperVInventoryService — scheduled re-sync, reads, legacy wrappers', () => {
  it('enqueues every host except auth-failed, credential-less and busy ones; actor system:scheduler', async () => {
    const h = makeHarness();
    const ok = await h.register('ok.lab');
    const authFailed = await h.register('auth.lab');
    const busy = await h.register('busy.lab');
    const noCred = await h.register('nocred.lab');
    h.db.tables.hosts.get(authFailed.id)!.connectionStatus = 'auth-failed';
    h.db.tables.hosts.get(noCred.id)!.credentialId = null;
    await h.service.enqueueDiscovery(busy.id, 'manual', USER);
    h.queue.add.mockClear();

    const s = await h.service.enqueueScheduledResync();
    expect(s).toMatchObject({ skippedAuthFailed: 1, skippedNoCredential: 1, skippedBusy: 1, failed: 0 });
    expect(s.enqueued).toHaveLength(1);
    expect(h.queue.add.mock.calls.map((c) => (c[1] as { hostId: string }).hostId)).toEqual([ok.id]);
    expect(await h.service.getRun(s.enqueued[0])).toMatchObject({ trigger: 'scheduled', actorId: 'system:scheduler' });
    expect(h.audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'hyperv.discovery.start', actor: { id: 'system:scheduler' } }));

    h.queue.add.mockRejectedValueOnce(new Error('redis'));
    h.db.tables.runs.clear();
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ failed: 1 });
  });

  it('getVm / snapshots / runs / 404s', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('standalone-2022-local')), testConnection: jest.fn() });
    const host = await h.register();
    const run = await h.discover(host.id);
    const vmRow = h.db.rows('vms').find((v) => v.vmName === 'sql01')!;
    const snap = await h.service.getVmSnapshot(vmRow.id);
    expect(snap).toMatchObject({ host: { id: host.id, connectionStatus: 'ok' }, vm: { vmName: 'sql01', lastRunId: run!.id } });
    expect(snap.vm.disks).toHaveLength(2);
    expect(JSON.stringify(snap)).not.toContain(FAKE_SECRET);
    const getVm = jest.spyOn(h.service, 'getVm');
    await h.service.getVmSnapshot(vmRow.id, 'tenant-a').catch(() => undefined);
    expect(getVm).toHaveBeenLastCalledWith(vmRow.id, 'tenant-a');
    getVm.mockRestore();
    const hostSnap = await h.service.getHostSnapshot(host.id);
    expect(hostSnap.vms).toHaveLength(6);
    expect(hostSnap.vms.reduce((n, v) => n + v.disks.length, 0)).toBe(8);
    expect(await h.service.listRuns(host.id, 1000)).toHaveLength(1);
    await expect(h.service.getVm('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getRun('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.listSwitches('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
    expect(await h.service.getClusters(PROJECT_ID)).toEqual([]);
    await expect(h.service.getClusters(PROJECT_ID, 'tenant-a')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails stale running discovery runs during worker startup recovery', async () => {
    const h = makeHarness();
    const host = await h.register();
    const run = await h.discover(host.id);
    const row = h.db.tables.runs.get(run!.id)!;
    row.status = 'running';
    row.startedAt = new Date(Date.now() - 10 * 60 * 1000);

    await expect(h.service.recoverStaleRuns()).resolves.toBe(1);
    expect(h.db.tables.runs.get(run!.id)).toMatchObject({ status: 'failed', errorType: 'unknown' });
  });

  it('checks tenant project ownership before reading clusters', async () => {
    const h = makeHarness();
    const projects = { findOne: jest.fn().mockResolvedValue({ id: PROJECT_ID, tenantId: 'tenant-a' }) };
    (h.service as unknown as { projects: typeof projects }).projects = projects;

    await expect(h.service.getClusters(PROJECT_ID, 'tenant-a')).resolves.toEqual([]);
    expect(projects.findOne).toHaveBeenCalledWith(PROJECT_ID, 'tenant-a');
  });

  it('legacy POST /discover registers once, then reuses the host (case-insensitive) and applies the given settings', async () => {
    const h = makeHarness();
    const r1 = await h.service.legacyDiscover({ migrationProjectId: PROJECT_ID, host: 'HV9.lab', credentialId: CRED_ID }, USER);
    expect(r1).toEqual({ runId: expect.any(String), hostId: expect.any(String), jobId: r1.runId });
    const r2 = await h.service.legacyDiscover({ migrationProjectId: PROJECT_ID, host: 'hv9.LAB', credentialId: CRED_ID, ignoreSslErrors: true, winrmScheme: 'http' }, USER);
    expect(r2.hostId).toBe(r1.hostId);
    expect(h.db.rows('hosts')).toHaveLength(1);
    expect(h.db.rows('hosts')[0]).toMatchObject({ role: 'source', verifyCert: false, winrmScheme: 'http', winrmPort: 5985 });
    expect(h.queue.add.mock.calls.map((c) => c[1])).toEqual([{ runId: r1.runId, hostId: r1.hostId }, { runId: r2.runId, hostId: r1.hostId }]);
  });

  it('legacy POST /discover/sync registers and discovers inline', async () => {
    const h = makeHarness({ discover: jest.fn().mockResolvedValue(fixtureResult('cluster-node-2019-csv')), testConnection: jest.fn() });
    const r = await h.service.legacyDiscoverSync({ migrationProjectId: PROJECT_ID, host: '10.10.0.21', credentialId: CRED_ID }, USER);
    expect(r.run).toMatchObject({ status: 'partial', vmCount: 2, trigger: 'manual' });
    expect(h.queue.add).not.toHaveBeenCalled();
    expect(h.db.rows('vms')).toHaveLength(2);
  });
});
