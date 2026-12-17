// M2-05: physical server registration, connection tests, queued discovery, sync and legacy routes.
// In-memory DB stand-in + fake adapter factory (no network, no Postgres/Redis). All values SYNTHETIC.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));
// The package index also loads the vCenter adapter (ESM node-fetch); only the M2 parts are needed.
jest.mock('@pwt-ms/discovery-adapters', () => ({
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/errors'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/target-policy'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/windows-inventory.adapter'),
  ...jest.requireActual('@pwt-ms/discovery-adapters/dist/adapters/linux-inventory.adapter'),
}));

import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { evaluatePhysical, physicalRulesVersion } from '@pwt-ms/assessment-rules';
import {
  DiscoveryAuthError, DiscoveryConnectionError, DiscoveryHostKeyMismatchError, DiscoveryParseError,
  DiscoveryRemoteScriptError, DiscoveryTimeoutError, DiscoveryUnsupportedOsError,
} from '@pwt-ms/discovery-adapters';
import {
  ADMIN, ENGINEER, FAKE_KEY, FAKE_PASSPHRASE, FAKE_SECRET, KEY_CRED, PROJECT_ID, SSH_CRED, WIN_CRED,
  makeResult, makeStandaloneHarness, warning,
} from './helpers/standalone-harness';
import { dbError } from './helpers/standalone-in-memory-db';
import { StandaloneServerEntity } from '../src/standalone-inventory/entities/standalone-server.entity';

const FP_A = 'SHA256:c3ludGhldGljLWhvc3Qta2V5LUEtZm9yLXRlc3Rz';
const FP_B = 'SHA256:c3ludGhldGljLWhvc3Qta2V5LUItcm90YXRlZA';
const GiB = 1024 ** 3;

afterEach(() => {
  delete process.env.PWT_MS_INVENTORY_ALLOW_LOOPBACK;
});

describe('StandaloneInventoryService — registration (M2-05)', () => {
  it('registers a Windows server: 201 view, connectionStatus unknown, family default port, audited without secrets', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    expect(s).toMatchObject({
      migrationProjectId: PROJECT_ID, address: 'srv-win01.corp.example.test', osFamily: 'windows', credentialId: WIN_CRED,
      port: null, effectivePort: 5986, winrmScheme: 'https', verifyCert: true, useSudo: false, connectionStatus: 'unknown',
      discoveredAt: null, hostname: null, blockerCount: 0, findingCounts: { blocker: 0, warning: 0, info: 0 }, sshHostKeySha256: null,
    });
    expect(h.db.row('servers', s.id)).toMatchObject({ osType: 'windows', inventory: null, domainJoined: null });
    expect(h.auditActions()).toEqual(['physical.server.create:success']);
    expect(JSON.stringify(h.audit.record.mock.calls)).not.toContain(FAKE_SECRET);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled();
  });

  it('Linux defaults: port 22; http WinRM default 5985 for Windows', async () => {
    const h = makeStandaloneHarness();
    expect(await h.register('linux', '10.20.30.40', { useSudo: true })).toMatchObject({ effectivePort: 22, useSudo: true, osFamily: 'linux' });
    expect(await h.register('windows', '10.20.30.41', { winrmScheme: 'http' })).toMatchObject({ effectivePort: 5985 });
    expect(await h.register('windows', '10.20.30.42', { port: 15986 })).toMatchObject({ port: 15986, effectivePort: 15986 });
  });

  it.each([
    ['windows', SSH_CRED],
    ['windows', KEY_CRED],
    ['linux', WIN_CRED],
  ])('credential kind must match the family: %s with %s → 400, audited, nothing stored', async (osFamily, credentialId) => {
    const h = makeStandaloneHarness();
    await expect(h.service.registerServer({ migrationProjectId: PROJECT_ID, address: '10.1.1.1', osFamily, credentialId } as never, ENGINEER))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(h.db.rows('servers')).toHaveLength(0);
    expect(h.auditCalls('physical.server.create')[0]).toMatchObject({ outcome: 'failure', details: { reason: 'credential-invalid' } });
  });

  it('linux accepts ssh-key credentials; unknown credential → 404', async () => {
    const h = makeStandaloneHarness();
    await expect(h.register('linux', '10.1.1.2', { credentialId: KEY_CRED })).resolves.toMatchObject({ credentialId: KEY_CRED });
    await expect(h.register('linux', '10.1.1.3', { credentialId: '00000000-0000-4000-8000-000000000000' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['127.0.0.1', '169.254.169.254', 'localhost', '::1', '0.0.0.0', '224.0.0.1', '255.255.255.255', 'fe80::1'])(
    'target policy: %s → 400 at registration, audited, nothing stored', async (address) => {
      const h = makeStandaloneHarness();
      await expect(h.register('windows', address)).rejects.toThrow(BadRequestException);
      expect(h.db.rows('servers')).toHaveLength(0);
      expect(h.auditCalls('physical.server.create')[0]).toMatchObject({ outcome: 'failure', details: { reason: 'target-policy' } });
    },
  );

  it('target policy: private ranges are allowed; PWT_MS_INVENTORY_ALLOW_LOOPBACK=true allows loopback (dev only)', async () => {
    const h = makeStandaloneHarness();
    for (const a of ['10.0.0.5', '172.16.4.4', '192.168.1.10', 'fd00::5']) await expect(h.register('linux', a)).resolves.toBeDefined();
    process.env.PWT_MS_INVENTORY_ALLOW_LOOPBACK = 'true';
    await expect(h.register('linux', '127.0.0.1')).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(h.register('linux', '169.254.169.254')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('duplicate address in the project (case-insensitive) → 409; same address in another project is fine', async () => {
    const h = makeStandaloneHarness();
    await h.register('windows', 'SRV-A.corp.example.test');
    await expect(h.register('windows', 'srv-a.CORP.example.test')).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.registerServer({ migrationProjectId: 'b3c4d5e6-0000-4000-8000-000000000001', address: 'srv-a.corp.example.test', osFamily: 'windows', credentialId: WIN_CRED } as never, ENGINEER))
      .resolves.toBeDefined();
  });

  it('Postgres 23505 (race) → 409; 23503 → 400; any other write error → 503 without the driver text', async () => {
    const h = makeStandaloneHarness();
    h.db.failOn('servers', 'insert', dbError('23505', 'duplicate key value violates unique constraint'));
    await expect(h.register('windows', '10.9.9.1')).rejects.toBeInstanceOf(ConflictException);
    h.db.failOn('servers', 'insert', dbError('23503', 'violates foreign key constraint'));
    await expect(h.register('windows', '10.9.9.2')).rejects.toBeInstanceOf(BadRequestException);
    h.db.failOn('servers', 'insert', dbError('XX000', `boom ${FAKE_SECRET}`));
    const err = await h.register('windows', '10.9.9.3').catch((e: Error) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as Error).message).not.toContain(FAKE_SECRET);
  });
});

describe('StandaloneInventoryService — list, detail, update, delete (M2-05)', () => {
  it('list filters by project and osFamily; detail adds inventory/findings; unknown id → 404', async () => {
    const h = makeStandaloneHarness();
    const w = await h.register('windows');
    const l = await h.register('linux');
    expect((await h.service.listServers({ migrationProjectId: PROJECT_ID })).map((s) => s.id).sort()).toEqual([w.id, l.id].sort());
    expect((await h.service.listServers({ osFamily: 'linux' })).map((s) => s.id)).toEqual([l.id]);
    expect(await h.service.listServers()).toHaveLength(2);
    expect(await h.service.getServerDetail(w.id)).toMatchObject({ id: w.id, inventory: null, findings: [], lastRunId: null });
    await expect(h.service.getServerDetail('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('PATCH connection settings → status unknown again, audited with the changed field names', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockRejectedValueOnce(new DiscoveryTimeoutError('timed out', 'x'));
    await h.discover(s.id);
    expect((await h.service.getServerDetail(s.id)).connectionStatus).toBe('timeout');
    const u = await h.service.updateServer(s.id, { port: 5999, verifyCert: false, winrmScheme: 'http' }, ENGINEER);
    expect(u).toMatchObject({ port: 5999, verifyCert: false, winrmScheme: 'http', connectionStatus: 'unknown', lastErrorType: null });
    expect(h.auditCalls('physical.server.update').pop()).toMatchObject({ outcome: 'success', details: { changed: expect.arrayContaining(['port', 'verifyCert', 'winrmScheme']) } });
    // port null → family default; no-op patch → unchanged and not audited.
    expect(await h.service.updateServer(s.id, { port: null }, ENGINEER)).toMatchObject({ port: null, effectivePort: 5985 });
    const before = h.audit.record.mock.calls.length;
    await h.service.updateServer(s.id, { port: null, verifyCert: false }, ENGINEER);
    expect(h.audit.record.mock.calls.length).toBe(before);
  });

  it('PATCH address: target policy 400, duplicate 409; credential kind checked against the family', async () => {
    const h = makeStandaloneHarness();
    const l = await h.register('linux', '10.20.30.40');
    await h.register('linux', '10.20.30.41');
    await expect(h.service.updateServer(l.id, { address: '169.254.169.254' }, ENGINEER)).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.updateServer(l.id, { address: '10.20.30.41' }, ENGINEER)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.updateServer(l.id, { credentialId: WIN_CRED }, ENGINEER)).rejects.toBeInstanceOf(BadRequestException);
    expect(await h.service.updateServer(l.id, { credentialId: KEY_CRED, address: 'srv-lnx01.lab.example.test', useSudo: true }, ENGINEER))
      .toMatchObject({ credentialId: KEY_CRED, address: 'srv-lnx01.lab.example.test', useSudo: true });
    h.db.failOn('servers', 'update', dbError('23505', 'duplicate'));
    await expect(h.service.updateServer(l.id, { address: 'other.lab.example.test' }, ENGINEER)).rejects.toBeInstanceOf(ConflictException);
  });

  it('resetHostKey is admin-only: engineer → 403 and nothing changes (audited); admin → pin cleared, status unknown, audited', async () => {
    const h = makeStandaloneHarness();
    const l = await h.register('linux');
    h.db.tables.servers.get(l.id)!.sshHostKeySha256 = FP_A;
    h.db.tables.servers.get(l.id)!.connectionStatus = 'host-key-mismatch';

    await expect(h.service.updateServer(l.id, { resetHostKey: true, port: 2222 }, ENGINEER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.db.row('servers', l.id)).toMatchObject({ sshHostKeySha256: FP_A, port: null, connectionStatus: 'host-key-mismatch' });
    expect(h.auditCalls('physical.server.host-key-reset')[0]).toMatchObject({ outcome: 'failure', details: { reason: 'forbidden' } });

    // A plain settings change by an engineer does NOT clear a host-key mismatch (never retried automatically).
    expect(await h.service.updateServer(l.id, { port: 2222 }, ENGINEER)).toMatchObject({ port: 2222, connectionStatus: 'host-key-mismatch', sshHostKeySha256: FP_A });

    const r = await h.service.updateServer(l.id, { resetHostKey: true }, ADMIN);
    expect(r).toMatchObject({ sshHostKeySha256: null, connectionStatus: 'unknown' });
    expect(h.auditCalls('physical.server.host-key-reset').pop()).toMatchObject({
      outcome: 'success', actor: { id: ADMIN.sub }, details: { previousFingerprint: FP_A },
    });
  });

  it('PATCH osFamily on a legacy row (NULL family): set once, osType follows, credential kind checked, audited; then discoverable', async () => {
    const h = makeStandaloneHarness();
    const legacy = await h.service.upsert(PROJECT_ID, { hostname: 'old-01', osType: 'bare-metal' as never }, ENGINEER);
    expect(legacy.osFamily).toBeNull();
    await expect(h.service.enqueueDiscovery(legacy.id, 'manual', ENGINEER)).rejects.toBeInstanceOf(ConflictException);

    const u = await h.service.updateServer(legacy.id, { osFamily: 'linux', credentialId: SSH_CRED }, ENGINEER);
    expect(u).toMatchObject({ osFamily: 'linux', credentialId: SSH_CRED, effectivePort: 22, connectionStatus: 'unknown' });
    expect(h.db.row('servers', legacy.id)).toMatchObject({ osType: 'linux' });
    expect(h.auditCalls('physical.server.update').pop()).toMatchObject({
      outcome: 'success', details: { changed: expect.arrayContaining(['osFamily', 'osType', 'credentialId']) },
    });
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux'));
    expect(await h.discover(legacy.id)).toMatchObject({ status: 'succeeded' });

    // Changing an already-set family → 400, nothing stored, audited; same value is a no-op.
    await expect(h.service.updateServer(legacy.id, { osFamily: 'windows' }, ENGINEER)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.db.row('servers', legacy.id)).toMatchObject({ osFamily: 'linux', osType: 'linux' });
    expect(h.auditCalls('physical.server.update').pop()).toMatchObject({ outcome: 'failure', details: { reason: 'os-family-immutable' } });
    await expect(h.service.updateServer(legacy.id, { osFamily: 'linux' }, ENGINEER)).resolves.toMatchObject({ osFamily: 'linux' });
  });

  it('PATCH osFamily validates the EXISTING credential against the new family (400 on mismatch, nothing stored)', async () => {
    const h = makeStandaloneHarness();
    const w = await h.register('windows', '10.6.6.6'); // winrm credential
    h.db.tables.servers.get(w.id)!.osFamily = null; // legacy row that already references a credential
    await expect(h.service.updateServer(w.id, { osFamily: 'linux' }, ENGINEER)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.db.row('servers', w.id)).toMatchObject({ osFamily: null });
    expect(h.auditCalls('physical.server.update').pop()).toMatchObject({ outcome: 'failure', details: { reason: 'credential-invalid' } });
    // Family + a matching new credential in the same PATCH is fine; so is the family matching the existing credential.
    await expect(h.service.updateServer(w.id, { osFamily: 'linux', credentialId: KEY_CRED }, ENGINEER)).resolves.toMatchObject({ osFamily: 'linux', credentialId: KEY_CRED });
    const w2 = await h.register('windows', '10.6.6.7');
    h.db.tables.servers.get(w2.id)!.osFamily = null;
    await expect(h.service.updateServer(w2.id, { osFamily: 'windows' }, ENGINEER)).resolves.toMatchObject({ osFamily: 'windows', credentialId: WIN_CRED });
    // No credential at all: the family alone can be set.
    const l = await h.service.upsert(PROJECT_ID, { hostname: 'old-02' });
    h.db.tables.servers.get(l.id)!.osFamily = null;
    await expect(h.service.updateServer(l.id, { osFamily: 'windows' }, ENGINEER)).resolves.toMatchObject({ osFamily: 'windows', credentialId: null });
  });

  it('resetHostKey on a Windows server → 400', async () => {
    const h = makeStandaloneHarness();
    const w = await h.register('windows');
    await expect(h.service.updateServer(w.id, { resetHostKey: true }, ADMIN)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('DELETE removes the record and its runs (inventory only), audited; unknown → 404; FK violation → 409', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    await h.discover(s.id);
    expect(h.db.rows('runs')).toHaveLength(1);
    await h.service.removeServer(s.id, ADMIN);
    expect(h.db.rows('servers')).toHaveLength(0);
    expect(h.db.rows('runs')).toHaveLength(0);
    expect(h.auditCalls('physical.server.delete')[0]).toMatchObject({ outcome: 'success', details: { scope: 'inventory-only' } });
    await expect(h.service.removeServer(s.id, ADMIN)).rejects.toBeInstanceOf(NotFoundException);
    const s2 = await h.register('windows', '10.5.5.5');
    h.db.failOn('servers', 'delete', dbError('23503', 'fk'));
    await expect(h.service.removeServer(s2.id, ADMIN)).rejects.toBeInstanceOf(ConflictException);
    h.db.failOn('servers', 'delete', new Error('disk full'));
    await expect(h.service.removeServer(s2.id, ADMIN)).rejects.toThrow('disk full');
  });
});

describe('StandaloneInventoryService — discovery runs and sync (M2-05)', () => {
  it('enqueue: queued run + job data exactly {runId, serverId}, one attempt, M0-05 retention; nothing resolved yet', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    const { runId } = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    expect(h.queue.add).toHaveBeenCalledWith('discover-server', { runId, serverId: s.id }, {
      attempts: 1, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 }, jobId: runId,
    });
    expect(JSON.stringify(h.queue.add.mock.calls)).not.toContain(FAKE_SECRET);
    expect(h.credentials.resolveSecret).not.toHaveBeenCalled();
    expect(await h.service.getRun(runId)).toMatchObject({ status: 'queued', trigger: 'manual', actorId: ENGINEER.sub, serverId: s.id });
    expect(h.auditCalls('physical.discovery.start')[0]).toMatchObject({ actor: { id: ENGINEER.sub }, details: { runId, trigger: 'manual' } });
  });

  it('scopes discovery-run reads and worker loads to the persisted tenant', async () => {
    const h = makeStandaloneHarness();
    const server = await h.register('windows', 'tenant-a-server.lab');
    h.db.tables.servers.get(server.id)!.tenantId = 'tenant-a';
    const { runId } = await h.service.enqueueDiscovery(server.id, 'manual', ENGINEER);
    h.db.tables.runs.get(runId)!.tenantId = 'tenant-a';

    expect(await h.service.getRun(runId, 'tenant-a')).toMatchObject({ id: runId });
    await expect(h.service.getRun(runId, 'tenant-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(await h.service.runDiscovery(runId, 'tenant-b')).toBeNull();
  });

  it('discover/test on a row with NULL osFamily or NULL credentialId → 409', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.db.tables.servers.get(s.id)!.osFamily = null;
    await expect(h.service.enqueueDiscovery(s.id, 'manual', ENGINEER)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.testConnection(s.id, ENGINEER)).rejects.toBeInstanceOf(ConflictException);
    h.db.tables.servers.get(s.id)!.osFamily = 'windows';
    h.db.tables.servers.get(s.id)!.credentialId = null;
    await expect(h.service.enqueueDiscovery(s.id, 'manual', ENGINEER)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.testConnection(s.id, ENGINEER)).rejects.toBeInstanceOf(ConflictException);
    expect(h.db.rows('runs')).toHaveLength(0);
  });

  it('queue down → 503, run recorded as failed (unknown), finish audited', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.queue.add.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(h.service.enqueueDiscovery(s.id, 'manual', ENGINEER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(h.db.rows('runs')[0]).toMatchObject({ status: 'failed', errorType: 'unknown' });
    expect(h.auditCalls('physical.discovery.finish')[0]).toMatchObject({ outcome: 'failure', details: { reason: 'queue-unavailable' } });
  });

  it('Windows success: inventory, summary, findings, legacy scalars, run counts; secret only inside the adapter call', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows', 'srv-win01.corp.example.test', { port: 5986, verifyCert: false });
    const result = makeResult('windows', { warnings: [warning('not-applicable', 'tpm')] });
    h.adapters.discover.mockResolvedValueOnce(result);
    const run = await h.discover(s.id);

    expect(h.adapters.factory.windows).toHaveBeenCalledTimes(1);
    const opts = h.adapters.factory.windows.mock.calls[0][0];
    expect(opts).toMatchObject({ address: 'srv-win01.corp.example.test', port: 5986, winrmScheme: 'https', verifyCert: false, allowLoopback: false });
    expect(opts.credentials).toEqual({ username: 'svc-inventory', password: '', domain: 'CORP' }); // wiped after the call
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(WIN_CRED, expect.objectContaining({ purpose: 'physical-discovery', correlationId: run!.id }), ['winrm']);

    const findings = evaluatePhysical(result);
    expect(run).toMatchObject({
      status: 'succeeded', diskCount: 2, findingsCount: findings.length, blockerCount: findings.filter((f) => f.severity === 'blocker').length,
      scriptVersion: result.scriptVersion, schemaVersion: 1, rawOutputSha256: result.rawOutputSha256, errorType: null,
      warnings: result.warnings,
    });
    const d = await h.service.getServerDetail(s.id);
    expect(d).toMatchObject({
      id: s.id, connectionStatus: 'ok', lastRunId: run!.id, lastErrorType: null,
      hostname: 'SRV-WIN01', fqdn: 'srv-win01.corp.example.test', osName: result.os.name, osVersion: '10.0.20348', osBuild: '20348.2340',
      cpuModel: 'Synthetic CPU 2.4GHz', cpuCores: 8, cpuLogicalProcessors: 16, totalRamGb: 32, totalDiskGb: 1504,
      ipAddresses: ['10.20.0.15', 'fe80::1'], macAddresses: ['00:15:5d:00:00:01'], domain: 'corp.example.test', domainJoined: true,
      bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0', manufacturer: 'Fabrikam Servers Inc.',
      model: 'FS-1100 Gen10', serialNumber: 'SYNTH-0001', isVirtual: false, virtualPlatform: null, architecture: 'x64', kernelVersion: null,
      hasLvm: false, hasSoftwareRaid: false, hasDynamicDisks: false, bootDiskPartitionStyle: 'gpt',
      inventory: result, findings, findingsRulesVersion: physicalRulesVersion(), sshHostKeySha256: null,
    });
    expect(d.discoveredAt).not.toBeNull();
    expect(d.findingsEvaluatedAt).not.toBeNull();
    expect(h.db.row('servers', s.id)).toMatchObject({ osType: 'windows' });
    expect(h.db.row('servers', s.id)!.lastSuccessAt).not.toBeNull();
    expect(JSON.stringify([h.db.rows('servers'), h.db.rows('runs'), h.audit.record.mock.calls])).not.toContain(FAKE_SECRET);
    expect(h.auditActions()).toEqual(['physical.server.create:success', 'physical.discovery.start:success', 'physical.discovery.finish:success']);
  });

  it('partial only when a warning reason is not `not-applicable` (Lead Architect decision)', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { warnings: [warning('not-applicable', 'firmware'), warning('insufficient-privileges', 'volumes')] }));
    expect(await h.discover(s.id)).toMatchObject({ status: 'partial' });
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { warnings: [] }));
    expect(await h.discover(s.id)).toMatchObject({ status: 'succeeded' });
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { warnings: [warning('command-missing', 'raid')] }));
    expect(await h.discover(s.id)).toMatchObject({ status: 'partial' });
    expect((await h.service.getServerDetail(s.id)).hasSoftwareRaid).toBeNull(); // raid section gap → unknown, not false
  });

  it('findings stored with blockerCount (dynamic disk = blocker; unknown findings are warnings, never blockers)', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    const base = makeResult('windows');
    const result = makeResult('windows', { disks: [{ ...base.disks[0] }, { ...base.disks[1], isDynamic: true }] });
    h.adapters.discover.mockResolvedValueOnce(result);
    const run = await h.discover(s.id);
    const d = await h.service.getServerDetail(s.id);
    expect(d.findings.find((f) => f.ruleId === 'physical.disk.dynamic')).toMatchObject({ result: 'fail', severity: 'blocker' });
    const blockers = d.findings.filter((f) => f.severity === 'blocker').length;
    expect(blockers).toBeGreaterThanOrEqual(1);
    expect(d.blockerCount).toBe(blockers);
    expect(d.findingCounts.blocker).toBe(blockers);
    expect(d.findings.filter((f) => f.result === 'unknown').every((f) => f.severity !== 'blocker')).toBe(true);
    expect(run).toMatchObject({ blockerCount: blockers, findingsCount: d.findings.length });
    expect(d.hasDynamicDisks).toBe(true);
    expect((await h.service.listServers())[0]).toMatchObject({ blockerCount: blockers, findingCounts: d.findingCounts });
  });

  it('unknown sizes stay NULL: memory and any disk size; no flagged boot disk → NULL partition style', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    const base = makeResult('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', {
      hardware: { ...base.hardware, memoryBytes: null },
      disks: [{ ...base.disks[0], sizeBytes: null, isBoot: null, isSystem: null, isDynamic: null }, { ...base.disks[1], isBoot: null, isSystem: null }],
    }));
    await h.discover(s.id);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ totalRamGb: null, totalDiskGb: null, bootDiskPartitionStyle: null, hasDynamicDisks: null });
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { disks: [], warnings: [warning('insufficient-privileges', 'disks')] }));
    await h.discover(s.id);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ totalDiskGb: null, hasDynamicDisks: null });
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { disks: [] }));
    await h.discover(s.id);
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ totalDiskGb: 0, hasDynamicDisks: false });
  });

  it('re-discovery keeps the server id and replaces inventory and findings', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    const base = makeResult('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { disks: [{ ...base.disks[0] }, { ...base.disks[1], isDynamic: true }] }));
    const r1 = await h.discover(s.id);
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows', { disks: [base.disks[0]], rawOutputSha256: 'c'.repeat(64), os: { ...base.os, hostname: 'SRV-WIN01-NEW' } }));
    const r2 = await h.discover(s.id);
    expect(h.db.rows('servers')).toHaveLength(1);
    const d = await h.service.getServerDetail(s.id);
    expect(d).toMatchObject({ id: s.id, hostname: 'SRV-WIN01-NEW', lastRunId: r2!.id, totalDiskGb: 480, hasDynamicDisks: false });
    expect(d.inventory!.disks).toHaveLength(1);
    expect(d.findings.some((f) => f.ruleId === 'physical.disk.dynamic')).toBe(false);
    expect(r2!.id).not.toBe(r1!.id);
    expect((await h.service.listRuns(s.id)).map((r) => r.id).sort()).toEqual([r2!.id, r1!.id].sort());
  });

  it.each([
    [new DiscoveryAuthError('Access denied', 'x'), 'auth', 'auth-failed'],
    [new DiscoveryTimeoutError('timed out', 'x', 30000), 'timeout', 'timeout'],
    [new DiscoveryConnectionError('ECONNREFUSED', 'x'), 'connection', 'unreachable'],
    [new DiscoveryUnsupportedOsError('Windows 6.1 is older than 6.2', 'x'), 'unsupported-os', 'unsupported-os'],
    [new DiscoveryRemoteScriptError('PowerShell exited 1', 'x', 1, 'windows.disks'), 'remote-script', 'error'],
    [new DiscoveryParseError('not JSON'), 'parse', 'error'],
    [new Error('something odd'), 'unknown', 'error'],
  ])('adapter error %p → run failed (%s), server %s, inventory untouched', async (error, errorType, status) => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    const ok = await h.discover(s.id);
    const before = h.db.row('servers', s.id)!;
    h.adapters.discover.mockRejectedValueOnce(error);
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'failed', errorType });
    const after = h.db.row('servers', s.id)!;
    expect(after).toMatchObject({ connectionStatus: status, lastErrorType: errorType, lastRunId: ok!.id, lastSuccessAt: before.lastSuccessAt });
    for (const k of ['inventory', 'findings', 'blockerCount', 'hostname', 'totalDiskGb', 'discoveredAt', 'bootMode']) expect(after[k]).toEqual(before[k]);
    expect(h.auditCalls('physical.discovery.finish').pop()).toMatchObject({ outcome: 'failure', details: { errorType } });
    // The typed reason is visible on the server and the run.
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: status, lastErrorType: errorType, lastErrorMessage: expect.any(String) });
  });

  it('an error message that echoes the secret is redacted before it is stored', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockRejectedValueOnce(new DiscoveryAuthError(`login failed for password ${FAKE_SECRET}`, 'x'));
    const run = await h.discover(s.id);
    expect(run!.errorMessage).toContain('[REDACTED]');
    expect(JSON.stringify([h.db.rows('servers'), h.db.rows('runs'), h.audit.record.mock.calls])).not.toContain(FAKE_SECRET);
  });

  it('a DB failure in the middle of the sync rolls back everything: inventory unchanged, run failed (unknown)', async () => {
    // Infrastructure error before discovery (DB down while marking the run running) fails the job instead.
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    const { runId } = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    h.db.failOn('runs', 'update');
    await expect(h.service.runDiscovery(runId)).rejects.toThrow('injected failure');
    expect(h.adapters.discover).not.toHaveBeenCalled();

    const h2 = makeStandaloneHarness();
    const s2 = await h2.register('windows');
    h2.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    await h2.discover(s2.id);
    const before2 = h2.db.row('servers', s2.id)!;
    h2.adapters.discover.mockImplementationOnce(async () => {
      h2.db.failOn('runs', 'update'); // armed after the running-mark: hits the run update inside the sync transaction
      return makeResult('windows', { os: { ...makeResult('windows').os, hostname: 'CHANGED' } });
    });
    const run = await h2.discover(s2.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: 'Inventory could not be stored; nothing was changed' });
    const after2 = h2.db.row('servers', s2.id)!;
    expect(after2.hostname).toBe(before2.hostname);
    expect(after2.inventory).toEqual(before2.inventory);
    expect(after2.connectionStatus).toBe('error');
    expect(after2.lastRunId).toBe(before2.lastRunId);
  });

  it('worker edge cases: unknown run → null; finished run ignored; server deleted; credential removed after enqueue; wrong kind at resolve', async () => {
    const h = makeStandaloneHarness();
    expect(await h.service.runDiscovery('00000000-0000-4000-8000-000000000000')).toBeNull();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    const done = await h.discover(s.id);
    expect(await h.service.runDiscovery(done!.id)).toMatchObject({ id: done!.id, status: 'succeeded' });
    expect(h.adapters.discover).toHaveBeenCalledTimes(1);

    const q1 = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    h.db.tables.servers.get(s.id)!.credentialId = null;
    expect(await h.service.runDiscovery(q1.runId)).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: expect.stringContaining('no credential') });
    h.db.tables.servers.get(s.id)!.credentialId = WIN_CRED;

    const q2 = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    h.db.tables.servers.get(s.id)!.osFamily = null;
    expect(await h.service.runDiscovery(q2.runId)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('osFamily') });
    h.db.tables.servers.get(s.id)!.osFamily = 'windows';

    const q3 = await h.service.enqueueDiscovery(s.id, 'manual', ENGINEER);
    h.db.tables.servers.get(s.id)!.credentialId = SSH_CRED; // kind no longer matches the family
    expect(await h.service.runDiscovery(q3.runId)).toMatchObject({ status: 'failed', errorType: 'unknown', errorMessage: expect.stringContaining('Credential could not be resolved') });
    h.credentials.resolveSecret.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'CredentialResolutionError' }));
    h.db.tables.servers.get(s.id)!.credentialId = WIN_CRED;
    expect(await h.discover(s.id)).toMatchObject({ status: 'failed', errorMessage: 'Credential could not be resolved' });

    const q4 = await h.service.enqueueDiscovery(s.id, 'scheduled', 'system:scheduler');
    h.db.tables.servers.delete(s.id);
    expect(await h.service.runDiscovery(q4.runId)).toMatchObject({ status: 'failed', errorMessage: 'Server no longer exists' });
    await expect(h.service.getRun('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.listRuns('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('StandaloneInventoryService — Linux and SSH host key pinning (ADR-013)', () => {
  it('does not claim the pin when a concurrent first-use update loses the conditional race', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux', '10.20.30.40');
    const originalUpdate = h.db.manager.update.bind(h.db.manager);
    jest.spyOn(h.db.manager, 'update').mockImplementation((entity: any, where: any, patch: any) => {
      if (entity === StandaloneServerEntity && Object.prototype.hasOwnProperty.call(patch, 'sshHostKeySha256')) return { affected: 0 } as never;
      return originalUpdate(entity, where, patch);
    });
    h.adapters.hostKey.value = FP_A;
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux'));

    const run = await h.discover(s.id);

    expect(run).toMatchObject({ status: 'succeeded' });
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ sshHostKeySha256: null, connectionStatus: 'ok' });
    expect(h.auditCalls('physical.server.host-key-pinned')).toHaveLength(0);
  });

  it('first successful discovery pins the observed fingerprint (TOFU) and audits it; later connections pass the pin', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux', '10.20.30.40', { useSudo: true, port: 2222 });
    h.adapters.hostKey.value = FP_A;
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux'));
    const run = await h.discover(s.id);
    expect(h.adapters.factory.linux.mock.calls[0][0]).toMatchObject({ host: '10.20.30.40', port: 2222, useSudo: true, expectedHostKeyFingerprint: null });
    expect(h.adapters.factory.linux.mock.calls[0][0].credentials).toEqual({ username: 'svc-inventory', password: '' }); // wiped
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ sshHostKeySha256: FP_A, connectionStatus: 'ok', hasLvm: false, kernelVersion: '5.14.0-427.13.1.el9_4.x86_64' });
    expect(h.auditCalls('physical.server.host-key-pinned')).toEqual([expect.objectContaining({
      outcome: 'success', actor: expect.objectContaining({ id: ENGINEER.sub }), details: expect.objectContaining({ runId: run!.id, fingerprint: FP_A, trust: 'first-use' }),
    })]);

    h.adapters.discover.mockResolvedValueOnce(makeResult('linux'));
    await h.discover(s.id);
    expect(h.adapters.factory.linux.mock.calls[1][0]).toMatchObject({ expectedHostKeyFingerprint: FP_A });
    expect(h.auditCalls('physical.server.host-key-pinned')).toHaveLength(1);
  });

  it('host key mismatch → host-key-mismatch status, observed fingerprint in lastErrorMessage, pin unchanged, inventory untouched', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux');
    h.adapters.hostKey.value = FP_A;
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux'));
    await h.discover(s.id);
    const before = h.db.row('servers', s.id)!;
    h.adapters.discover.mockRejectedValueOnce(new DiscoveryHostKeyMismatchError('SSH host key of 10.20.30.40 does not match the pinned fingerprint.', '10.20.30.40', FP_B));
    const run = await h.discover(s.id);
    expect(run).toMatchObject({ status: 'failed', errorType: 'host-key-mismatch' });
    const d = await h.service.getServerDetail(s.id);
    expect(d).toMatchObject({ connectionStatus: 'host-key-mismatch', sshHostKeySha256: FP_A, lastErrorType: 'host-key-mismatch' });
    expect(d.lastErrorMessage).toContain(FP_B);
    expect(h.db.row('servers', s.id)!.inventory).toEqual(before.inventory);
    expect(h.auditCalls('physical.discovery.finish').pop()).toMatchObject({ outcome: 'failure', details: { errorType: 'host-key-mismatch', observedFingerprint: FP_B, pinnedFingerprint: FP_A } });
    // Scheduled re-sync never retries it.
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ enqueued: [], skippedHostKeyMismatch: 1 });
  });

  it('ssh-key credential → privateKey + passphrase passed (no password), wiped afterwards', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux', '10.20.30.40', { credentialId: KEY_CRED });
    let seen: unknown;
    h.adapters.factory.linux.mockImplementationOnce((o: { credentials: unknown }) => {
      seen = JSON.parse(JSON.stringify(o.credentials));
      return { discover: async () => makeResult('linux'), testConnection: jest.fn(), lastHostKeyFingerprint: FP_A };
    });
    await h.discover(s.id);
    expect(seen).toEqual({ username: 'svc-inventory', privateKey: FAKE_KEY, passphrase: FAKE_PASSPHRASE });
    expect(h.adapters.factory.linux.mock.calls[0][0].credentials).toEqual({ username: 'svc-inventory', privateKey: '', passphrase: '' });
    expect(h.credentials.resolveSecret).toHaveBeenCalledWith(KEY_CRED, expect.anything(), ['ssh-password', 'ssh-key']);
    expect(JSON.stringify([h.db.rows('servers'), h.db.rows('runs'), h.audit.record.mock.calls])).not.toContain(FAKE_PASSPHRASE);
  });

  it('Linux lvm null → hasLvm NULL (unknown); volume groups → true', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux');
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux', { lvm: null }));
    await h.discover(s.id);
    expect((await h.service.getServerDetail(s.id)).hasLvm).toBeNull();
    h.adapters.discover.mockResolvedValueOnce(makeResult('linux', { lvm: { volumeGroups: [{ name: 'vg0', sizeBytes: 1, freeBytes: 0, physicalVolumes: ['/dev/sda2'] }], logicalVolumes: [] } }));
    await h.discover(s.id);
    expect((await h.service.getServerDetail(s.id)).hasLvm).toBe(true);
  });
});

describe('StandaloneInventoryService — test-connection (M2-05)', () => {
  it('Windows ok: records a test-connection run, status ok, audited; no inventory written', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.testConnection.mockResolvedValueOnce({ hostname: 'SRV-WIN01', osName: 'Windows Server 2022', elevated: true, hostKeyFingerprint: null });
    const r = await h.service.testConnection(s.id, ENGINEER);
    expect(r).toMatchObject({ ok: true, connectionStatus: 'ok', hostname: 'SRV-WIN01', elevated: true, hostKeyPinned: false });
    expect(await h.service.getRun(r.runId)).toMatchObject({ trigger: 'test-connection', status: 'succeeded' });
    expect(h.adapters.factory.windows.mock.calls[0][0]).toMatchObject({ timeoutSeconds: 30, commandTimeoutSeconds: 30 });
    expect(await h.service.getServerDetail(s.id)).toMatchObject({ connectionStatus: 'ok', inventory: null, discoveredAt: null });
    expect(h.auditCalls('physical.server.test-connection')[0]).toMatchObject({ outcome: 'success', details: { connectionStatus: 'ok' } });
  });

  it('Linux ok pins the host key on first success (audited); a pinned server is not re-pinned', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux');
    h.adapters.testConnection.mockResolvedValue({ hostname: 'srv-lnx01', osName: 'RHEL 9.4', elevated: false, hostKeyFingerprint: FP_A });
    expect(await h.service.testConnection(s.id, ENGINEER)).toMatchObject({ ok: true, hostKeyFingerprint: FP_A, hostKeyPinned: true, elevated: false });
    expect((await h.service.getServerDetail(s.id)).sshHostKeySha256).toBe(FP_A);
    expect(h.adapters.factory.linux.mock.calls[0][0]).toMatchObject({ connectTimeoutMs: 30000, commandTimeoutMs: 30000 });
    expect(await h.service.testConnection(s.id, ENGINEER)).toMatchObject({ ok: true, hostKeyPinned: false });
    expect(h.adapters.factory.linux.mock.calls[1][0]).toMatchObject({ expectedHostKeyFingerprint: FP_A });
    expect(h.auditCalls('physical.server.host-key-pinned')).toHaveLength(1);
  });

  it('failure → typed errorType + status; mismatch returns the observed fingerprint', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('linux');
    h.db.tables.servers.get(s.id)!.sshHostKeySha256 = FP_A;
    h.adapters.testConnection.mockRejectedValueOnce(new DiscoveryHostKeyMismatchError('mismatch', 'x', FP_B));
    const r = await h.service.testConnection(s.id, ENGINEER);
    expect(r).toMatchObject({ ok: false, errorType: 'host-key-mismatch', connectionStatus: 'host-key-mismatch', hostKeyFingerprint: FP_B });
    expect(r.message).toContain(FP_B);
    expect(h.db.row('servers', s.id)).toMatchObject({ sshHostKeySha256: FP_A, connectionStatus: 'host-key-mismatch' });
    h.adapters.testConnection.mockRejectedValueOnce(new DiscoveryAuthError('denied', 'x'));
    expect(await h.service.testConnection(s.id, ENGINEER)).toMatchObject({ ok: false, errorType: 'auth', connectionStatus: 'auth-failed' });
  });

  it('times out after the 30 s budget (shortened here) → timeout', async () => {
    const h = makeStandaloneHarness();
    h.service.testConnectionTimeoutMs = 20;
    const s = await h.register('windows');
    h.adapters.testConnection.mockReturnValueOnce(new Promise(() => undefined));
    expect(await h.service.testConnection(s.id, ENGINEER)).toMatchObject({ ok: false, errorType: 'timeout', connectionStatus: 'timeout' });
  });
});

describe('StandaloneInventoryService — scheduled re-sync', () => {
  it('skips auth-failed, host-key-mismatch, not-discoverable and busy servers; enqueues the rest as system:scheduler', async () => {
    const h = makeStandaloneHarness();
    const ok = await h.register('windows', '10.0.0.1');
    const authFailed = await h.register('windows', '10.0.0.2');
    const mismatch = await h.register('linux', '10.0.0.3');
    const legacy = await h.register('windows', '10.0.0.4');
    const busy = await h.register('windows', '10.0.0.5');
    h.db.tables.servers.get(authFailed.id)!.connectionStatus = 'auth-failed';
    h.db.tables.servers.get(mismatch.id)!.connectionStatus = 'host-key-mismatch';
    h.db.tables.servers.get(legacy.id)!.osFamily = null;
    await h.service.enqueueDiscovery(busy.id, 'manual', ENGINEER);
    h.queue.add.mockClear();
    const summary = await h.service.enqueueScheduledResync();
    expect(summary).toMatchObject({ skippedAuthFailed: 1, skippedHostKeyMismatch: 1, skippedNotDiscoverable: 1, skippedBusy: 1, failed: 0 });
    expect(summary.enqueued).toHaveLength(1);
    expect(h.queue.add.mock.calls[0][1]).toEqual({ runId: summary.enqueued[0], serverId: ok.id });
    expect(await h.service.getRun(summary.enqueued[0])).toMatchObject({ trigger: 'scheduled', actorId: 'system:scheduler' });
    expect(h.auditCalls('physical.discovery.start').pop()).toMatchObject({ actor: { id: 'system:scheduler' } });
    for (const r of h.db.tables.runs.values()) r.status = 'succeeded';
    h.queue.add.mockRejectedValueOnce(new Error('down'));
    expect(await h.service.enqueueScheduledResync()).toMatchObject({ failed: 1 });
  });

  it('a scheduled run is finished and audited as system:scheduler', async () => {
    const h = makeStandaloneHarness();
    const s = await h.register('windows');
    h.adapters.discover.mockResolvedValueOnce(makeResult('windows'));
    const { enqueued } = await h.service.enqueueScheduledResync();
    await h.service.runDiscovery(enqueued[0]);
    expect(h.auditCalls('physical.discovery.finish').pop()).toMatchObject({ actor: { id: 'system:scheduler' }, outcome: 'success' });
    expect(await h.service.getServerSnapshot(s.id)).toMatchObject({ server: { id: s.id, connectionStatus: 'ok' }, capturedAt: expect.any(Date) });
  });
});

describe('StandaloneInventoryService — legacy routes (deprecated, one release)', () => {
  it('upsert creates a row with address = fqdn ?? hostname and osFamily from osType; audited as legacy', async () => {
    const h = makeStandaloneHarness();
    const a = await h.service.upsert(PROJECT_ID, { hostname: 'web-01', fqdn: 'web-01.corp.example.test', osType: 'windows' }, ENGINEER);
    expect(a).toMatchObject({ address: 'web-01.corp.example.test', osFamily: 'windows', hostname: 'web-01', domainJoined: null });
    const b = await h.service.upsert(PROJECT_ID, { hostname: 'db-01', osType: 'bare-metal' as never });
    expect(b).toMatchObject({ address: 'db-01', osFamily: null });
    expect(h.auditCalls('physical.server.create').map((e) => e.details.legacy)).toEqual([true, true]);
  });

  it('upsert finds by (project, hostname), then by lower(address); never flips a registered family', async () => {
    const h = makeStandaloneHarness();
    const reg = await h.register('linux', 'SRV-LNX01.lab.example.test');
    const u = await h.service.upsert(PROJECT_ID, { hostname: 'srv-lnx01', fqdn: 'srv-lnx01.LAB.example.test', osType: 'windows', cpuCores: 4 }, ENGINEER);
    expect(u.id).toBe(reg.id);
    expect(u).toMatchObject({ osFamily: 'linux', osType: 'windows', cpuCores: 4, hostname: 'srv-lnx01' });
    const again = await h.service.upsert(PROJECT_ID, { hostname: 'srv-lnx01', totalRamGb: 8 });
    expect(again.id).toBe(reg.id);
    expect(h.db.rows('servers')).toHaveLength(1);
    expect(h.auditCalls('physical.server.update')).toHaveLength(2);
  });

  it('mass-assignment: id / migrationProjectId in the body are ignored', async () => {
    const h = makeStandaloneHarness();
    const a = await h.service.upsert(PROJECT_ID, { hostname: 'web-02', id: 'attacker-id', migrationProjectId: 'other' } as never);
    expect(a.id).not.toBe('attacker-id');
    expect(a.migrationProjectId).toBe(PROJECT_ID);
  });

  it('upsert write error → 409 on unique violation, never the driver text', async () => {
    const h = makeStandaloneHarness();
    h.db.failOn('servers', 'insert', dbError('23505', 'dup'));
    await expect(h.service.upsert(PROJECT_ID, { hostname: 'x-01' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('getServers / getServer / summary (NULL numerics count as 0) / tolerant delete', async () => {
    const h = makeStandaloneHarness();
    await h.service.upsert(PROJECT_ID, { hostname: 'w1', osType: 'windows', cpuCores: 4, totalRamGb: 16, totalDiskGb: 500, domainJoined: true, windowsRoles: ['IIS', 'DNS'] });
    await h.service.upsert(PROJECT_ID, { hostname: 'l1', osType: 'linux', cpuCores: 2, totalRamGb: 8, windowsRoles: [] });
    await h.register('windows', '10.7.7.7'); // registered only: every numeric NULL
    expect(await h.service.getServers(PROJECT_ID, 'linux')).toHaveLength(1);
    await expect(h.service.getServers(PROJECT_ID, undefined, 'tenant-a')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(await h.service.getInventorySummary(PROJECT_ID)).toEqual({
      total: 3, windows: 2, linux: 1, domainJoined: 1, topRoles: ['IIS', 'DNS'], totalCpuCores: 6, totalRamGb: 24, totalDiskGb: 500,
    });
    const id = (await h.service.getServers(PROJECT_ID))[0].id;
    expect(await h.service.getServer(id)).toMatchObject({ id });
    await expect(h.service.getServer('nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.deleteServer('nope')).resolves.toBeUndefined();
    await h.service.deleteServer(id, ADMIN);
    expect(h.auditCalls('physical.server.delete').pop()).toMatchObject({ outcome: 'success' });
    h.db.failOn('servers', 'delete', new Error('disk full'));
    const other = (await h.service.getServers(PROJECT_ID))[0].id;
    await expect(h.service.deleteServer(other)).rejects.toThrow('disk full');
  });

  it('fails stale running discovery runs during worker startup recovery', async () => {
    const h = makeStandaloneHarness();
    const server = await h.register('windows');
    const run = await h.discover(server.id);
    const row = h.db.tables.runs.get(run!.id)!;
    row.status = 'running';
    row.startedAt = new Date(Date.now() - 10 * 60 * 1000);

    await expect(h.service.recoverStaleRuns()).resolves.toBe(1);
    expect(h.db.tables.runs.get(run!.id)).toMatchObject({ status: 'failed', errorType: 'unknown' });
  });
});
