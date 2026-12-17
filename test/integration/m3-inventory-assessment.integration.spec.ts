/**
 * M3-03 + M0-10 integration evidence: migration-center + risk-analysis against REAL Postgres and Redis.
 *
 * What is real here:
 * - two Nest applications (migration-center AppModule, risk-analysis AppModule) booted in-process, each
 *   listening on its own 127.0.0.1 port, bootstrapped like their main.ts (global prefix, ValidationPipe,
 *   AllExceptionsFilter, NfLoggerService);
 * - TypeORM against the compose Postgres (synchronize:false, migrations already applied), Bull + its worker
 *   on the compose Redis, the Redis throttler storage and the Redis HMAC nonce store;
 * - the user JWT guard (`JwtAuthGuard` + `RolesGuard` from @pwt-ms/auth-guard, unchanged): it fetches a JWKS
 *   over HTTP from a tiny 127.0.0.1 server started by this spec, which publishes the public half of an RSA key
 *   generated for this run. Tokens are signed with that key. Keycloak is never contacted;
 * - the internal HMAC client (risk-analysis `InternalServiceClient`) and guard (migration-center
 *   `InternalAuthGuard`/`JwtAuthGuard` HMAC path) with the dev shared secret from docker-compose.yml;
 * - the credential vault with the public dev master key from docker-compose.yml (AES-256-GCM, real encrypt/decrypt).
 *
 * What is faked: only the discovery transport. HYPERV_ADAPTER and PHYSICAL_ADAPTER_FACTORY are overridden to
 * return the anonymised real lab output in fixtures/lab-2026-12-14-workstation.json (no WinRM, no SSH).
 * The no-real-hosts guard is loaded below: any connection or DNS query to a non-loopback address fails the test.
 *
 * Every row / Redis job created here is removed again in afterAll (by id).
 */
import '../setup/no-real-hosts';
import { createServer, type Server } from 'http';
import { generateKeyPairSync, randomUUID, type KeyObject } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { AddressInfo } from 'net';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import Redis from 'ioredis';
import * as jwt from 'jsonwebtoken';

jest.setTimeout(120_000);

// ─── Environment (dev values from docker-compose.services.yml / docker-compose.yml) ─────────────────────────
const DB = {
  host: process.env.PWT_MS_DB_HOST ?? 'localhost',
  port: Number(process.env.PWT_MS_DB_PORT ?? 5432),
  user: process.env.PWT_MS_DB_USER ?? 'pwt-migration',
  password: process.env.PWT_MS_DB_PASS ?? 'pwt-migration_dev',
  database: process.env.PWT_MS_DB_NAME ?? 'pwt-migration',
};
const REDIS_URL = 'redis://localhost:6379/0';
/** docker-compose.yml, every service: dev-only internal HMAC secret. */
const INTERNAL_SECRET = 'dev-local-internal-auth-secret-not-for-production-use';
/** docker-compose.yml, migration-center: "Development-only key (random, public in this repo)". */
const DEV_MASTER_KEY = '2Hdjz4IgXhrLGQq/tRoDpQY3ZjvE6DLpV7Bi915GL4g=';
const FAKE_SECRET = 'integration-only-not-a-real-password';
const RUN_TAG = randomUUID().slice(0, 8);
const TENANT = `it-m3-${RUN_TAG}`;
const KID = `it-m3-key-${RUN_TAG}`;

const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'lab-2026-12-14-workstation.json'), 'utf8'));
const HV_RESULT = FIXTURE.hypervDiscoveryResult;
const PH_RESULT = FIXTURE.physicalDiscoveryResult;

// ─── Evidence log ─────────────────────────────────────────────────────────────────────────────────────────
const evidence: Array<{ check: string; observed: unknown }> = [];
function record(check: string, observed: unknown): void {
  evidence.push({ check, observed });
  // eslint-disable-next-line no-console
  console.log(`[evidence] ${check}: ${JSON.stringify(observed)}`);
}

// ─── Shared state ────────────────────────────────────────────────────────────────────────────────────────
let jwksServer: Server;
let issuer: string;
let privateKey: KeyObject;
let mcApp: INestApplication;
let raApp: INestApplication;
let mcBase: string;
let raBase: string;
let pg: Client;
let redis: Redis;
const mcRequests: Array<{ method: string; url: string; caller: string | null; signed: boolean; status: number }> = [];
const adapterCalls = { hyperv: [] as Array<{ address: string; username: string; secretMatches: boolean }>, physical: [] as Array<{ address: string; username: string; secretMatches: boolean; port?: number }> };

const ids = {
  projectId: '' as string,
  credentialId: '' as string,
  hostId: '' as string,
  serverId: '' as string,
  hvRunId: '' as string,
  phRunId: '' as string,
  assessmentIds: [] as string[],
};
let auditCountBefore = 0;

function token(roles: string[], sub = `it-${roles[0]}-${RUN_TAG}`): string {
  return jwt.sign(
    { sub, preferred_username: `${roles[0]}-${RUN_TAG}`, realm_access: { roles }, tenant_id: TENANT },
    privateKey,
    { algorithm: 'RS256', keyid: KID, issuer, audience: 'account', expiresIn: '15m' },
  );
}
let ADMIN = '';
let ENGINEER = '';
let VIEWER = '';

async function http(base: string, method: string, path: string, bearer: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = undefined;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
  return { status: res.status, body: json, text };
}

async function pollRun(kind: 'hyperv-inventory' | 'standalone-inventory', runId: string) {
  const deadline = Date.now() + 30_000;
  const seen: string[] = [];
  for (;;) {
    const r = await http(mcBase, 'GET', `/migration-center/${kind}/runs/${runId}`, ENGINEER);
    expect(r.status).toBe(200);
    if (seen[seen.length - 1] !== r.body.status) seen.push(r.body.status);
    if (['succeeded', 'partial', 'failed'].includes(r.body.status)) return { run: r.body, seen };
    if (Date.now() > deadline) throw new Error(`run ${runId} still ${r.body.status} after 30 s`);
    await new Promise((res) => setTimeout(res, 200));
  }
}

async function bootApp(appModule: unknown, opts: { prefix?: string; override?: (b: any) => any; requestLog?: boolean }): Promise<{ app: INestApplication; base: string }> {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const { Test } = require('@nestjs/testing');
  const { ValidationPipe } = require('@nestjs/common');
  const { NfLoggerService, AllExceptionsFilter } = require('@pwt-ms/logger');
  /* eslint-enable @typescript-eslint/no-var-requires */
  let builder = Test.createTestingModule({ imports: [appModule] });
  if (opts.override) builder = opts.override(builder);
  const moduleRef = await builder.compile();
  const app: INestApplication = moduleRef.createNestApplication({ bufferLogs: true });
  // Same bootstrap as the service's main.ts (helmet/compression/CORS/Swagger left out: not under test).
  if (opts.prefix) app.setGlobalPrefix(opts.prefix, { exclude: ['health', 'readiness', 'metrics'] });
  const logger = app.get(NfLoggerService);
  app.useLogger(logger);
  app.useGlobalFilters(new AllExceptionsFilter(logger));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, stopAtFirstError: false }));
  if (opts.requestLog) {
    // Test-only request log (evidence that the internal route was really hit, and by whom).
    app.use((req: any, res: any, next: () => void) => {
      res.on('finish', () => mcRequests.push({
        method: req.method,
        url: req.originalUrl,
        caller: (req.headers['x-nf-service'] as string) ?? null,
        signed: typeof req.headers['x-nf-signature'] === 'string',
        status: res.statusCode,
      }));
      next();
    });
  }
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}` };
}

// ─── Setup / teardown ────────────────────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  try { await setup(); } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[setup failed]', Object.prototype.toString.call(e), (e as any)?.constructor?.name, String((e as any)?.message), require('util').inspect(e, { depth: 4 }));
    throw e;
  }
});

async function setup(): Promise<void> {
  // Local JWKS (replaces Keycloak; the JwtAuthGuard/JwksService code path is unchanged).
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  privateKey = pair.privateKey;
  const jwk = { ...(pair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: KID, alg: 'RS256', use: 'sig' };
  jwksServer = createServer((req, res) => {
    if (req.url?.endsWith('/protocol/openid-connect/certs')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => jwksServer.listen(0, '127.0.0.1', () => r()));
  const jwksPort = (jwksServer.address() as AddressInfo).port;
  issuer = `http://127.0.0.1:${jwksPort}/realms/pwt-it`;

  Object.assign(process.env, {
    NODE_ENV: 'test',
    PWT_MS_DB_HOST: DB.host, PWT_MS_DB_PORT: String(DB.port), PWT_MS_DB_USER: DB.user, PWT_MS_DB_PASS: DB.password, PWT_MS_DB_NAME: DB.database,
    PWT_MS_REDIS_URL: REDIS_URL,
    PWT_MS_KEYCLOAK_JWKS_URI: `${issuer}/protocol/openid-connect/certs`,
    PWT_MS_KEYCLOAK_ISSUER: issuer,
    PWT_MS_KEYCLOAK_AUDIENCE: 'account',
    PWT_MS_INTERNAL_AUTH_SECRET: INTERNAL_SECRET,
    PWT_MS_CREDENTIAL_MASTER_KEY: DEV_MASTER_KEY,
    PWT_MS_CREDENTIAL_MASTER_KEY_ID: 'v1',
    // Only risk-analysis uses the InternalServiceClient in this flow, so the shared process env names it.
    PWT_MS_SERVICE_NAME: 'risk-analysis',
  });
  delete process.env.PWT_MS_INVENTORY_ALLOW_LOOPBACK;
  delete process.env.PWT_MS_HYPERV_RESYNC_CRON;
  delete process.env.PWT_MS_PHYSICAL_RESYNC_CRON;
  ADMIN = token(['admin']);
  ENGINEER = token(['engineer']);
  VIEWER = token(['viewer']);

  pg = new Client(DB);
  await pg.connect();
  redis = new Redis(REDIS_URL);
  auditCountBefore = Number((await pg.query('select count(*)::int as n from audit_events')).rows[0].n);

  // Modules are required only now: ConfigModule.forRoot validates process.env when app.module is loaded.
  /* eslint-disable @typescript-eslint/no-var-requires */
  const { AppModule: McAppModule } = require('../../apps/backend/migration-center/src/app.module');
  const { HYPERV_ADAPTER } = require('../../apps/backend/migration-center/src/hyperv-inventory/hyperv-inventory.constants');
  const { PHYSICAL_ADAPTER_FACTORY } = require('../../apps/backend/migration-center/src/standalone-inventory/standalone-inventory.constants');
  const { AppModule: RaAppModule } = require('../../apps/backend/risk-analysis/src/app.module');
  const { getMetadataArgsStorage } = require('typeorm');
  /* eslint-enable @typescript-eslint/no-var-requires */

  // Regression guard for D2 (fixed 2026-12-17): a `tenantId` column without an explicit type gets
  // design:type `Object` under the strict tsconfig and TypeORM refuses to boot (DataTypeNotSupportedError).
  const untypedTenantColumns: string[] = [];
  for (const col of getMetadataArgsStorage().columns) {
    if (col.propertyName === 'tenantId' && (!col.options.type || col.options.type === Object) && col.mode === 'regular') {
      untypedTenantColumns.push((col.target as { name: string }).name);
    }
  }
  record('D2 regression: entity tenantId columns without explicit type', untypedTenantColumns.sort());
  if (untypedTenantColumns.length > 0) {
    throw new Error(`D2 regression: tenantId columns without an explicit type: ${untypedTenantColumns.sort().join(', ')}`);
  }

  const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  const fakeHyperV = {
    discover: async (address: string, creds: { username: string; password: string }) => {
      adapterCalls.hyperv.push({ address, username: creds.username, secretMatches: creds.password === FAKE_SECRET });
      return clone(HV_RESULT);
    },
    testConnection: async () => { throw new Error('not used in this spec'); },
  };
  const physicalAdapter = (options: { address: string; port?: number; credentials: { username: string; password: string } }) => ({
    discover: async () => {
      adapterCalls.physical.push({ address: options.address, port: options.port, username: options.credentials.username, secretMatches: options.credentials.password === FAKE_SECRET });
      return clone(PH_RESULT);
    },
    testConnection: async () => { throw new Error('not used in this spec'); },
    lastHostKeyFingerprint: null,
  });
  const fakePhysicalFactory = { windows: physicalAdapter, linux: physicalAdapter };

  const mc = await bootApp(McAppModule, {
    prefix: 'migration-center',
    requestLog: true,
    override: (b) => b.overrideProvider(HYPERV_ADAPTER).useValue(fakeHyperV).overrideProvider(PHYSICAL_ADAPTER_FACTORY).useValue(fakePhysicalFactory),
  });
  mcApp = mc.app; mcBase = mc.base;
  const ra = await bootApp(RaAppModule, {});
  raApp = ra.app; raBase = ra.base;
  record('apps listening', { migrationCenter: mcBase, riskAnalysis: raBase, jwksIssuer: issuer, tenant: TENANT });
}

afterAll(async () => {
  const cleanup: Record<string, number> = {};
  const del = async (label: string, sql: string, params: unknown[]) => {
    try { cleanup[label] = (await pg.query(sql, params)).rowCount ?? 0; } catch (e) { cleanup[label] = -1; record(`cleanup ${label} failed`, (e as Error).message); }
  };
  try {
    if (mcApp) {
      /* eslint-disable @typescript-eslint/no-var-requires */
      const { getQueueToken } = require('@nestjs/bull');
      /* eslint-enable @typescript-eslint/no-var-requires */
      for (const [q, id] of [['hyperv-discovery', ids.hvRunId], ['physical-discovery', ids.phRunId]] as const) {
        if (!id) continue;
        const job = await mcApp.get(getQueueToken(q)).getJob(id);
        if (job) { await job.remove(); cleanup[`bull job ${q}`] = 1; }
      }
    }
    if (pg) {
      const auditTargets = [ids.credentialId, ids.hostId, ids.serverId, ids.projectId].filter(Boolean);
      const runIds = [ids.hvRunId, ids.phRunId].filter(Boolean);
      if (ids.assessmentIds.length) await del('risk_assessments (+findings cascade)', 'delete from risk_assessments where id = any($1::uuid[])', [ids.assessmentIds]);
      if (ids.hostId) await del('hyperv_hosts (+switches/runs/vms cascade)', 'delete from hyperv_hosts where id = $1', [ids.hostId]);
      if (ids.serverId) await del('standalone_servers (+runs cascade)', 'delete from standalone_servers where id = $1', [ids.serverId]);
      if (ids.credentialId) await del('managed_credentials', 'delete from managed_credentials where id = $1', [ids.credentialId]);
      if (ids.projectId) {
        await del('activity_log', 'delete from activity_log where "migrationProjectId" = $1', [ids.projectId]);
        await del('migration_projects (+phases cascade)', 'delete from migration_projects where id = $1', [ids.projectId]);
      }
      await del('audit_events', 'delete from audit_events where "targetId" = any($1::text[]) or "correlationId" = any($2::text[])', [auditTargets, runIds]);
      const after = Number((await pg.query('select count(*)::int as n from audit_events')).rows[0].n);
      record('cleanup', { ...cleanup, auditEventsBefore: auditCountBefore, auditEventsAfter: after });
    }
  } finally {
    if (raApp) await raApp.close();
    if (mcApp) await mcApp.close();
    if (redis) await redis.quit();
    if (pg) await pg.end();
    if (jwksServer) await new Promise((r) => jwksServer.close(() => r(undefined)));
    // eslint-disable-next-line no-console
    console.log(`[evidence-summary] ${JSON.stringify(evidence, null, 1)}`);
  }
});

// ─── 1. Project + credential ─────────────────────────────────────────────────────────────────────────────
describe('M3-03 / M0-10: inventory → assessment against real Postgres + Redis', () => {
  it('1a. migration project: HTTP create (D3 regression: environment descriptors are accepted)', async () => {
    const body = {
      projectId: `IT-M3-${RUN_TAG}`, name: `it-m3 ${RUN_TAG}`, scenario: 'onprem-to-onprem', subScenario: 'physical-to-hyperv',
      categories: ['standalone-servers', 'hyperv'],
      sourceEnvironment: { type: 'on-premises' }, targetEnvironment: { type: 'on-premises' },
    };
    const r = await http(mcBase, 'POST', '/migration-center/migration-projects', ENGINEER, body);
    record('D3 regression: POST migration-projects with source/targetEnvironment', { status: r.status, message: r.status >= 400 ? r.body?.message : undefined });
    expect(r.status).toBe(201);
    if (r.status === 201) {
      ids.projectId = r.body.id;
    } else {
      // D3: CreateMigrationProjectDto declares sourceEnvironment/targetEnvironment without class-validator
      // decorators, so the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects every real body.
      // The task allows creating the project row directly; it is stamped with the JWT's tenant.
      expect(r.status).toBe(400);
      const ins = await pg.query(
        `insert into migration_projects ("projectId", name, scenario, "subScenario", categories, status, "currentPhase", "sourceEnvironment", "targetEnvironment", "assignedEngineerIds", metadata, "tenantId")
         values ($1, $2, $3, $4, $5::jsonb, 'draft', 'discovery', $6::jsonb, $7::jsonb, '[]'::jsonb, '{}'::jsonb, $8) returning id`,
        [body.projectId, body.name, body.scenario, body.subScenario, JSON.stringify(body.categories), JSON.stringify(body.sourceEnvironment), JSON.stringify(body.targetEnvironment), TENANT]);
      ids.projectId = ins.rows[0].id;
    }
    const row = (await pg.query('select "tenantId", status from migration_projects where id = $1', [ids.projectId])).rows[0];
    record('db migration_projects row', row);
    expect(row.tenantId).toBe(TENANT);
  });

  it('1b. creates a managed winrm credential over HTTP; the response carries no secret', async () => {
    const r = await http(mcBase, 'POST', '/migration-center/credentials', ADMIN, {
      name: `it-m3-winrm-${RUN_TAG}`, kind: 'winrm', username: 'lab-user', domain: 'LAB-WS01', secret: FAKE_SECRET, migrationProjectId: ids.projectId,
    });
    record('POST credentials', { status: r.status, keys: r.body && Object.keys(r.body).sort(), keyVersion: r.body?.keyVersion });
    expect(r.status).toBe(201);
    expect(r.text).not.toContain(FAKE_SECRET);
    expect(r.body).not.toHaveProperty('secret');
    expect(r.body).not.toHaveProperty('ciphertext');
    ids.credentialId = r.body.id;

    const engineerCreate = await http(mcBase, 'POST', '/migration-center/credentials', ENGINEER, {
      name: `it-m3-denied-${RUN_TAG}`, kind: 'winrm', username: 'x', secret: FAKE_SECRET,
    });
    record('POST credentials as engineer (admin-only route)', { status: engineerCreate.status });
    expect(engineerCreate.status).toBe(403);
  });

  // ─── 2. Register + discover via the real Bull worker ─────────────────────────────────────────────────
  it('2a. registers the Hyper-V host (role target) and the physical Windows server', async () => {
    const h = await http(mcBase, 'POST', '/migration-center/hyperv-inventory/hosts', ENGINEER, {
      migrationProjectId: ids.projectId, address: '10.250.0.11', role: 'target', credentialId: ids.credentialId,
    });
    record('POST hyperv-inventory/hosts', { status: h.status, id: h.body?.id, role: h.body?.role, connectionStatus: h.body?.connectionStatus, winrmPort: h.body?.winrmPort });
    expect(h.status).toBe(201);
    ids.hostId = h.body.id;

    const s = await http(mcBase, 'POST', '/migration-center/standalone-inventory/servers', ENGINEER, {
      migrationProjectId: ids.projectId, address: '10.250.0.21', osFamily: 'windows', credentialId: ids.credentialId,
    });
    record('POST standalone-inventory/servers', { status: s.status, id: s.body?.id, osFamily: s.body?.osFamily, connectionStatus: s.body?.connectionStatus });
    expect(s.status).toBe(201);
    ids.serverId = s.body.id;
  });

  it('2b. viewer gets 403 on discover; unauthenticated gets 401; nothing is queued', async () => {
    const v1 = await http(mcBase, 'POST', `/migration-center/hyperv-inventory/hosts/${ids.hostId}/discover`, VIEWER);
    const v2 = await http(mcBase, 'POST', `/migration-center/standalone-inventory/servers/${ids.serverId}/discover`, VIEWER);
    const anon = await http(mcBase, 'POST', `/migration-center/hyperv-inventory/hosts/${ids.hostId}/discover`, null);
    const runs = Number((await pg.query('select (select count(*) from hyperv_discovery_runs where "hostId"=$1) + (select count(*) from standalone_discovery_runs where "serverId"=$2) as n', [ids.hostId, ids.serverId])).rows[0].n);
    record('viewer/anonymous discover', { viewerHyperV: v1.status, viewerPhysical: v2.status, anonymous: anon.status, runsCreated: runs });
    expect(v1.status).toBe(403);
    expect(v2.status).toBe(403);
    expect(anon.status).toBe(401);
    expect(runs).toBe(0);
  });

  it('2c. discover → 202 {runId} → real Bull worker → run succeeded/partial', async () => {
    const h = await http(mcBase, 'POST', `/migration-center/hyperv-inventory/hosts/${ids.hostId}/discover`, ENGINEER);
    const s = await http(mcBase, 'POST', `/migration-center/standalone-inventory/servers/${ids.serverId}/discover`, ENGINEER);
    record('POST discover', { hyperv: { status: h.status, body: h.body && Object.keys(h.body) }, physical: { status: s.status, body: s.body && Object.keys(s.body) } });
    expect(h.status).toBe(202);
    expect(s.status).toBe(202);
    expect(Object.keys(h.body)).toEqual(['runId']);
    expect(Object.keys(s.body)).toEqual(['runId']);
    ids.hvRunId = h.body.runId;
    ids.phRunId = s.body.runId;

    const hv = await pollRun('hyperv-inventory', ids.hvRunId);
    const ph = await pollRun('standalone-inventory', ids.phRunId);
    record('hyperv run', { statusesSeen: hv.seen, status: hv.run.status, vmCount: hv.run.vmCount, warnings: hv.run.warnings?.length, scriptVersion: hv.run.scriptVersion, errorType: hv.run.errorType });
    record('physical run', { statusesSeen: ph.seen, status: ph.run.status, diskCount: ph.run.diskCount, findingsCount: ph.run.findingsCount, blockerCount: ph.run.blockerCount, warnings: ph.run.warnings?.map((w: any) => `${w.section}:${w.reason}`), errorType: ph.run.errorType });
    expect(['succeeded', 'partial']).toContain(hv.run.status);
    expect(['succeeded', 'partial']).toContain(ph.run.status);
    // Only a not-applicable warning (client SKU features) → succeeded (§4b amendment 2026-11-30).
    expect(ph.run.status).toBe('succeeded');

    record('adapter calls (fake transport boundary)', adapterCalls);
    expect(adapterCalls.hyperv).toEqual([{ address: '10.250.0.11', username: 'lab-user', secretMatches: true }]);
    expect(adapterCalls.physical).toHaveLength(1);
    expect(adapterCalls.physical[0]).toMatchObject({ address: '10.250.0.21', username: 'lab-user', secretMatches: true });
  });

  // ─── 3. Postgres ──────────────────────────────────────────────────────────────────────────────────────
  it('3a. Postgres: Hyper-V host capabilities, storage, switches and run row', async () => {
    const host = (await pg.query(
      `select "connectionStatus", hostname, "osVersion", "osBuild", "cpuLogicalProcessors", "totalRamGb"::float as "totalRamGb", "freeRamGb"::float as "freeRamGb",
              "hypervVersion", "clusterName", capabilities, "storagePools", "lastRunId", "discoveredAt" is not null as discovered, "tenantId"
         from hyperv_hosts where id = $1`, [ids.hostId])).rows[0];
    const switches = (await pg.query('select name, "switchType", "allowManagementOs", "lastRunId" from hyperv_switches where "hostId" = $1 order by name', [ids.hostId])).rows;
    const run = (await pg.query('select status, trigger, "vmCount", "schemaVersion", "scriptVersion", "rawOutputSha256", warnings, "actorId" from hyperv_discovery_runs where id = $1', [ids.hvRunId])).rows[0];
    const vms = Number((await pg.query('select count(*) from hyperv_vms where "hostId" = $1', [ids.hostId])).rows[0].count);
    record('db hyperv_hosts', { ...host, capabilities: { defaultVmConfigVersion: host.capabilities.defaultVmConfigVersion, supportedVmConfigVersions: host.capabilities.supportedVmConfigVersions?.length, liveMigrationEnabled: host.capabilities.liveMigrationEnabled }, storagePools: host.storagePools });
    record('db hyperv_switches', switches.map((s: any) => ({ ...s, lastRunIdMatches: s.lastRunId === ids.hvRunId, lastRunId: undefined })));
    record('db hyperv_discovery_runs', { ...run, rawOutputSha256MatchesFixture: run.rawOutputSha256 === HV_RESULT.rawOutputSha256, rawOutputSha256: undefined });
    record('db hyperv_vms count', vms);

    expect(host.connectionStatus).toBe('ok');
    expect(host.hostname).toBe('LAB-WS01');
    expect(host.tenantId).toBe(TENANT);
    expect(host.freeRamGb).toBeCloseTo(38.2, 2);
    expect(host.totalRamGb).toBeCloseTo(63.43, 2);
    expect(host.cpuLogicalProcessors).toBe(16);
    expect(host.capabilities.defaultVmConfigVersion).toBe('12.0');
    expect(host.capabilities.supportedVmConfigVersions).toHaveLength(14);
    expect(host.storagePools).toEqual(HV_RESULT.host.storage);
    expect(host.lastRunId).toBe(ids.hvRunId);
    expect(host.discovered).toBe(true);
    expect(switches.map((s: any) => s.name)).toEqual(['Default Switch', 'WSL (Hyper-V firewall)']);
    expect(run).toMatchObject({ status: 'succeeded', trigger: 'manual', vmCount: 0, schemaVersion: 1, scriptVersion: 'hyperv-discovery/2026-11-18.1' });
    expect(run.rawOutputSha256).toBe(HV_RESULT.rawOutputSha256);
    expect(vms).toBe(0);
  });

  it('3b. Postgres: physical server inventory jsonb, summary columns, findings, blockerCount, run row', async () => {
    const s = (await pg.query(
      `select "connectionStatus", hostname, "osName", "osFamily", "osType", "bootMode", "secureBootEnabled", "tpmPresent", "tpmVersion", manufacturer, model, "serialNumber",
              "isVirtual", architecture, "kernelVersion", "hasLvm", "hasSoftwareRaid", "hasDynamicDisks", "bootDiskPartitionStyle", "cpuCores",
              "totalRamGb"::float as "totalRamGb", "totalDiskGb"::float as "totalDiskGb", "domainJoined", "macAddresses", "ipAddresses",
              findings, "findingsRulesVersion", "blockerCount", "lastRunId", "tenantId",
              jsonb_array_length(inventory->'services') as services, jsonb_array_length(inventory->'disks') as disks,
              jsonb_array_length(inventory->'volumes') as volumes, jsonb_array_length(inventory->'nics') as nics,
              inventory->'firmware' as firmware, inventory->>'rawOutputSha256' as sha
         from standalone_servers where id = $1`, [ids.serverId])).rows[0];
    const run = (await pg.query('select status, trigger, "diskCount", "findingsCount", "blockerCount", "scriptVersion", warnings from standalone_discovery_runs where id = $1', [ids.phRunId])).rows[0];
    record('db standalone_servers', { ...s, findings: s.findings.map((f: any) => `${f.ruleId}:${f.result}/${f.severity}`), sha: undefined, shaMatchesFixture: s.sha === PH_RESULT.rawOutputSha256 });
    record('db standalone_discovery_runs', run);

    expect(s.connectionStatus).toBe('ok');
    expect(s.tenantId).toBe(TENANT);
    expect(s.hostname).toBe('LAB-WS01');
    expect(s.osName).toBe('Microsoft Windows 11 Pro');
    expect(s).toMatchObject({ bootMode: 'uefi', secureBootEnabled: true, tpmPresent: true, tpmVersion: '2.0', isVirtual: false, architecture: 'x64', serialNumber: 'ANON-SERIAL-0001', hasDynamicDisks: false, bootDiskPartitionStyle: 'gpt', cpuCores: 16, domainJoined: false });
    expect(s.firmware).toEqual(PH_RESULT.firmware);
    expect(s.services).toBe(325);
    expect(s.disks).toBe(1);
    expect(s.volumes).toBe(6);
    expect(s.nics).toBe(7);
    expect(s.sha).toBe(PH_RESULT.rawOutputSha256);
    expect(s.totalRamGb).toBeCloseTo(63.43, 2);
    expect(s.totalDiskGb).toBeCloseTo(PH_RESULT.disks[0].sizeBytes / 1024 ** 3, 1);
    expect(s.lastRunId).toBe(ids.phRunId);
    expect(s.findingsRulesVersion).toBeTruthy();
    expect(s.blockerCount).toBe(s.findings.filter((f: any) => f.result === 'fail' && f.severity === 'blocker').length);
    expect(run).toMatchObject({ status: 'succeeded', trigger: 'manual', diskCount: 1, findingsCount: s.findings.length, blockerCount: s.blockerCount });
  });

  it('3c. Postgres: no plaintext secret anywhere in the database; credential row is ciphertext only', async () => {
    const cred = (await pg.query('select kind, username, "keyVersion", length(ciphertext) as len, "lastUsedAt" is not null as used, "tenantId" from managed_credentials where id = $1', [ids.credentialId])).rows[0];
    const credRowText = (await pg.query('select t::text as t from managed_credentials t where id = $1', [ids.credentialId])).rows[0].t as string;
    const tables = (await pg.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`)).rows.map((r: any) => r.table_name as string);
    const hits: Record<string, number> = {};
    for (const t of tables) {
      const n = Number((await pg.query(`select count(*) from "${t}" t where t::text like '%' || $1 || '%'`, [FAKE_SECRET])).rows[0].count);
      if (n > 0) hits[t] = n;
    }
    record('db managed_credentials row', cred);
    record('db full-text secret scan', { tablesScanned: tables.length, tablesContainingSecret: hits });
    expect(cred).toMatchObject({ kind: 'winrm', username: 'lab-user', keyVersion: 'v1', used: true, tenantId: TENANT });
    expect(cred.len).toBeGreaterThan(40);
    expect(credRowText).not.toContain(FAKE_SECRET);
    expect(hits).toEqual({});
  });

  it('3d. Postgres: audit_events has discovery and credential.resolve rows, none containing the secret', async () => {
    const rows = (await pg.query(
      `select action, outcome, "actorId", "targetType", "targetId", "correlationId", details::text as details, service
         from audit_events where "targetId" = any($1::text[]) or "correlationId" = any($2::text[]) order by timestamp`,
      [[ids.credentialId, ids.hostId, ids.serverId], [ids.hvRunId, ids.phRunId]])).rows;
    const summary = rows.map((r: any) => `${r.service}|${r.action}|${r.outcome}|${r.actorId}`);
    record('db audit_events', summary);
    const actions = rows.map((r: any) => r.action);
    for (const a of ['credential.create', 'hyperv.host.register', 'physical.server.create', 'hyperv.discovery.start', 'hyperv.discovery.finish', 'physical.discovery.start', 'physical.discovery.finish']) {
      expect(actions).toContain(a);
    }
    const resolves = rows.filter((r: any) => r.action === 'credential.resolve');
    record('credential.resolve audit rows', resolves.map((r: any) => ({ outcome: r.outcome, actorId: r.actorId, correlationId: r.correlationId, details: JSON.parse(r.details) })));
    expect(resolves.length).toBeGreaterThanOrEqual(2);
    expect(resolves.every((r: any) => r.outcome === 'success' && r.actorId === 'system:migration-center')).toBe(true);
    expect(resolves.map((r: any) => r.correlationId).sort()).toEqual([ids.hvRunId, ids.phRunId].sort());
    expect(rows.every((r: any) => !r.details.includes(FAKE_SECRET))).toBe(true);
    expect(rows.every((r: any) => r.service === 'migration-center')).toBe(true);
  });

  // ─── 4. Redis ─────────────────────────────────────────────────────────────────────────────────────────
  it('4. Redis: bull job data is ids only ({runId, hostId|serverId, tenantId}); no secret in any key', async () => {
    const hvJob = await redis.hgetall(`bull:hyperv-discovery:${ids.hvRunId}`);
    const phJob = await redis.hgetall(`bull:physical-discovery:${ids.phRunId}`);
    record('redis bull:hyperv-discovery job', { fields: Object.keys(hvJob).sort(), data: hvJob.data, opts: hvJob.opts, finishedOn: !!hvJob.finishedOn, returnvalue: hvJob.returnvalue });
    record('redis bull:physical-discovery job', { fields: Object.keys(phJob).sort(), data: phJob.data, opts: phJob.opts, finishedOn: !!phJob.finishedOn, returnvalue: phJob.returnvalue });
    // Contract §4a/§4b says job data is {runId, hostId} / {runId, serverId}. Since the tenant-scoping work the
    // services also add tenantId (non-secret routing data). Recorded as contract drift D4; asserted exactly.
    const hvData = JSON.parse(hvJob.data);
    const phData = JSON.parse(phJob.data);
    record('CONTRACT DRIFT D4 job data keys', { hyperv: Object.keys(hvData).sort(), physical: Object.keys(phData).sort() });
    expect(hvData).toEqual({ runId: ids.hvRunId, hostId: ids.hostId, tenantId: TENANT });
    expect(phData).toEqual({ runId: ids.phRunId, serverId: ids.serverId, tenantId: TENANT });
    expect(JSON.parse(hvJob.opts)).toMatchObject({ attempts: 1, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });
    expect(JSON.parse(phJob.opts)).toMatchObject({ attempts: 1, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } });

    // Dump every key of the whole Redis database (bull:*, throttler, HMAC nonces) and search it.
    const keys: string[] = [];
    let cursor = '0';
    do { const [c, batch] = await redis.scan(cursor, 'COUNT', 500); cursor = c; keys.push(...batch); } while (cursor !== '0');
    const leaks: string[] = [];
    const credIdLeaks: string[] = [];
    for (const k of keys) {
      const type = await redis.type(k);
      let content = '';
      if (type === 'string') content = (await redis.get(k)) ?? '';
      else if (type === 'hash') content = JSON.stringify(await redis.hgetall(k));
      else if (type === 'list') content = JSON.stringify(await redis.lrange(k, 0, -1));
      else if (type === 'set') content = JSON.stringify(await redis.smembers(k));
      else if (type === 'zset') content = JSON.stringify(await redis.zrange(k, 0, -1));
      if (content.includes(FAKE_SECRET)) leaks.push(k);
      if (k.startsWith('bull:') && content.includes(ids.credentialId)) credIdLeaks.push(k);
    }
    const bullKeys = keys.filter((k) => k.startsWith('bull:hyperv-discovery:') || k.startsWith('bull:physical-discovery:')).sort();
    record('redis scan', { totalKeys: keys.length, bullKeysForBothQueues: bullKeys, keysContainingSecret: leaks, bullKeysContainingCredentialId: credIdLeaks });
    expect(leaks).toEqual([]);
    expect(credIdLeaks).toEqual([]);
  });

  // ─── 5. risk-analysis over HMAC ───────────────────────────────────────────────────────────────────────
  it('5a. D1 regression: compose-style base URL (no path) reaches the prefixed internal routes', async () => {
    // Compose default for the client is http://migration-center:3119 (no path); same shape here, on loopback.
    process.env.PWT_MS_MIGRATION_CENTER_INTERNAL_URL = mcBase;
    // assess() asserts both /migration-center/internal/inventory/* calls were signed and returned 200.
    await assess('#0 compose base URL', {});
  });

  async function assess(label: string, body: Record<string, unknown>) {
    const before = mcRequests.length;
    const r = await http(raBase, 'POST', `/risk-analysis/${ids.projectId}/assess/inventory`, ENGINEER, { sourceServerId: ids.serverId, targetHostId: ids.hostId, ...body });
    const internalHits = mcRequests.slice(before).map((x) => ({ ...x, url: x.url.replace(/\?.*$/, '?…') }));
    expect(r.status).toBe(201);
    ids.assessmentIds.push(r.body.id);
    const latest = await http(raBase, 'GET', `/risk-analysis/${ids.projectId}/latest/findings`, VIEWER);
    expect(latest.status).toBe(200);
    const dbFindings = (await pg.query('select "ruleId", result, severity, evidence from assessment_findings where "assessmentId" = $1 order by "ruleId"', [r.body.id])).rows;
    const dbAssessment = (await pg.query('select "overallScore"::float as score, "overallLevel", "generatedBy", "tenantId", jsonb_array_length("criticalBlockers") as blockers from risk_assessments where id = $1', [r.body.id])).rows[0];
    const byRule = Object.fromEntries(latest.body.map((f: any) => [f.ruleId, f]));
    record(`assessment ${label}`, {
      status: r.status, assessmentId: r.body.id, internalHits, db: dbAssessment,
      findings: latest.body.map((f: any) => ({ rule: f.ruleId, result: f.result, severity: f.severity, evidence: f.evidence })),
    });
    // Findings via the public API equal the rows persisted for this assessment.
    expect(latest.body.map((f: any) => f.ruleId).sort()).toEqual(dbFindings.map((f: any) => f.ruleId).sort());
    expect(latest.body.every((f: any) => f.assessmentId === r.body.id)).toBe(true);
    expect(dbAssessment.generatedBy).toBe('deterministic-inventory');
    expect(dbAssessment.tenantId).toBe(TENANT);
    // Both snapshots were fetched over HTTP from migration-center, HMAC-signed by risk-analysis, and accepted.
    expect(internalHits.map((x) => x.url.split('?')[0]).sort()).toEqual([
      `/migration-center/internal/inventory/hyperv/hosts/${ids.hostId}`,
      `/migration-center/internal/inventory/physical/servers/${ids.serverId}`,
    ]);
    expect(internalHits.every((x) => x.status === 200 && x.signed && x.caller === 'risk-analysis')).toBe(true);
    return { byRule, findings: latest.body as any[] };
  }

  it('5b. assess/inventory (no path, no mapping) fetches over HMAC; memory blocker from real numbers; network/storage unknown', async () => {
    process.env.PWT_MS_MIGRATION_CENTER_INTERNAL_URL = mcBase;
    const { byRule } = await assess('#1 default', {});
    expect(byRule['target.memory.capacity']).toMatchObject({ result: 'fail', severity: 'blocker' });
    expect(byRule['target.memory.capacity'].evidence.targetFreeRamGb).toBeCloseTo(38.2, 2);
    expect(byRule['target.memory.capacity'].evidence.requiredMemoryGb).toBeCloseTo(PH_RESULT.hardware.memoryBytes / 1024 ** 3, 5);
    expect(byRule['target.network.mapping']).toMatchObject({ result: 'unknown', severity: 'warning' });
    expect(byRule['target.network.mapping'].evidence).toMatchObject({ sourceNicCount: 3, mappingProvided: false, targetSwitchesProvided: true });
    expect(byRule['target.storage.capacity']).toMatchObject({ result: 'unknown', severity: 'warning' });
  });

  it('5c. assess/inventory with D:\\ and a complete NIC mapping: storage fails on real sizes, network and memory (32 GiB) pass', async () => {
    const { byRule } = await assess('#2 path+mapping', {
      targetStoragePath: 'D:\\',
      requestedMemoryGb: 32,
      networkMappings: {
        'vEthernet (WSL (Hyper-V firewall))': 'WSL (Hyper-V firewall)',
        WLAN: 'Default Switch',
        'vEthernet (Default Switch)': 'Default Switch',
      },
    });
    const rawGb = PH_RESULT.disks[0].sizeBytes / 1024 ** 3;
    expect(byRule['target.storage.capacity']).toMatchObject({ result: 'fail', severity: 'blocker', ref: 'D:\\' });
    expect(byRule['target.storage.capacity'].evidence.targetFreeGb).toBeCloseTo(378.24, 2);
    expect(byRule['target.storage.capacity'].evidence.rawRequiredDiskGb).toBeCloseTo(rawGb, 5);
    expect(byRule['target.storage.capacity'].evidence.requiredDiskGbWithHeadroom).toBeCloseTo(rawGb * 1.2, 5);
    expect(byRule['target.network.mapping']).toBeUndefined();
    expect(byRule['target.memory.capacity']).toBeUndefined();
  });

  it('5d. assess/inventory with an incomplete/invalid NIC mapping: network blocker names the NICs', async () => {
    const { byRule } = await assess('#3 bad mapping', {
      targetStoragePath: 'C:\\',
      networkMappings: { WLAN: 'External-Prod', 'vEthernet (Default Switch)': 'Default Switch' },
    });
    expect(byRule['target.network.mapping']).toMatchObject({ result: 'fail', severity: 'blocker' });
    expect(byRule['target.network.mapping'].evidence.missingNicNames).toEqual(['vEthernet (WSL (Hyper-V firewall))']);
    expect(byRule['target.network.mapping'].evidence.invalidMappings).toEqual([{ nic: 'WLAN', switch: 'External-Prod' }]);
    expect(byRule['target.storage.capacity']).toMatchObject({ result: 'fail', severity: 'blocker', ref: 'C:\\' });
    expect(byRule['target.storage.capacity'].evidence.targetFreeGb).toBeCloseTo(21.09, 2);
  });

  // ─── 6. Negative ──────────────────────────────────────────────────────────────────────────────────────
  it('6. internal route rejects missing / forged / gateway-signed / replayed HMAC; viewer cannot assess', async () => {
    /* eslint-disable @typescript-eslint/no-var-requires */
    const { InternalAuthService } = require('@pwt-ms/internal-auth');
    /* eslint-enable @typescript-eslint/no-var-requires */
    const signer = raApp.get(InternalAuthService);
    const path = `/migration-center/internal/inventory/physical/servers/${ids.serverId}`;
    const credPath = `/migration-center/internal/credentials/${ids.credentialId}/secret`;

    const none = await http(mcBase, 'GET', path, null);
    const userJwt = await http(mcBase, 'GET', path, ADMIN);
    const forgedHeaders = signer.signRequest('GET', path, '', 'risk-analysis');
    // Valid headers with one signature nibble flipped (= a signature not made with the shared secret).
    const sig = forgedHeaders['x-nf-signature'] as string;
    const forgedSig = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    const forged = await http(mcBase, 'GET', path, null, undefined, { ...forgedHeaders, 'x-nf-signature': forgedSig });
    const gateway = await http(mcBase, 'GET', path, null, undefined, signer.signRequest('GET', path, '', 'gateway'));
    const valid = signer.signRequest('GET', path, '', 'risk-analysis');
    const first = await http(mcBase, 'GET', path, null, undefined, valid);
    const replay = await http(mcBase, 'GET', path, null, undefined, valid);
    const credNoSig = await http(mcBase, 'GET', credPath, ADMIN);
    const viewerAssess = await http(raBase, 'POST', `/risk-analysis/${ids.projectId}/assess/inventory`, VIEWER, { sourceServerId: ids.serverId, targetHostId: ids.hostId });
    const results = {
      noHeaders: none.status, adminJwtOnly: userJwt.status, forgedSignature: forged.status, gatewaySigned: gateway.status,
      validSigned: first.status, replayedSameNonce: replay.status, credentialSecretWithJwtOnly: credNoSig.status, viewerAssessInventory: viewerAssess.status,
    };
    record('negative checks', results);
    expect(none.status).toBe(401);
    expect(userJwt.status).toBe(401);
    expect(forged.status).toBe(401);
    expect(gateway.status).toBe(401);
    expect(first.status).toBe(200);
    expect(first.text).not.toContain(FAKE_SECRET);
    expect(replay.status).toBe(401);
    expect(credNoSig.status).toBe(401);
    expect(credNoSig.text).not.toContain(FAKE_SECRET);
    expect(viewerAssess.status).toBe(403);
  });
});
