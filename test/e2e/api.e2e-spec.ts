/**
 * E2E API test suite — ProWinTech Migration Suite
 * Covers auth flows, all major service endpoints, error handling, and pagination.
 * Run with: jest --config jest.e2e.config.js
 * Requires all services running (docker-compose up or local).
 * Requires the local seed users: run `npm run keycloak:bootstrap` first (they are
 * no longer part of the realm export).
 */
import axios, { AxiosInstance } from 'axios';
import { SERVICE_ROUTES, ROUTE_NOT_REACHED, UPSTREAM_UNREACHABLE } from './helpers/service-routes';

const BASE = process.env.SERVICE_HOST || 'localhost';
const GATEWAY = `http://${BASE}:3100`;
const KC_URL = process.env.KC_URL || 'http://localhost:8080';
const REALM = process.env.KC_REALM || 'pwt-migration';
const CLIENT_ID = process.env.KC_CLIENT_ID || 'pwt-migration-web';
// Local seed user from `npm run keycloak:bootstrap`; override in CI/staging via env.
const ADMIN_USER = process.env.E2E_ADMIN_USER || 'admin@pwt-migration.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'Admin@ProWinTech1';

const http = axios.create({ timeout: 10000, validateStatus: () => true });

// ---- Auth helpers ----

async function getToken(username: string, password: string): Promise<string | null> {
  const res = await http.post(
    `${KC_URL}/realms/${REALM}/protocol/openid-connect/token`,
    new URLSearchParams({ grant_type: 'password', client_id: CLIENT_ID, username, password }),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );
  return res.data?.access_token ?? null;
}

function authed(token: string): AxiosInstance {
  return axios.create({ timeout: 10000, validateStatus: () => true, headers: { Authorization: `Bearer ${token}` } });
}

// ---- Test suites ----

describe('Gateway health', () => {
  it('GET /health returns 200', async () => {
    const res = await http.get(`${GATEWAY}/health`);
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');
  });
});

describe('Auth — unauthenticated requests are rejected', () => {
  const PROTECTED_PATHS = [
    `${GATEWAY}/proxy/discovery/assets`,
    `${GATEWAY}/proxy/topology/snapshots/project/test`,
    `${GATEWAY}/proxy/vm-migration/jobs?projectId=test`,
    `${GATEWAY}/proxy/cloud-migration/plans?projectId=test`,
    `${GATEWAY}/proxy/ad-migration/jobs?projectId=test`,
    `${GATEWAY}/proxy/troubleshoot/sessions?projectId=test`,
    `${GATEWAY}/proxy/risk-analysis/test/latest`,
    `${GATEWAY}/proxy/planning/test/plans`,
  ];

  it.each(PROTECTED_PATHS)('GET %s → 401 without token', async (path) => {
    const res = await http.get(path);
    expect([401, 403]).toContain(res.status);
  });
});

// ---- ADR-010: one real route per in-scope service through the gateway ----
// Gateway forwards /proxy/<service>/<rest> as /<service>/<rest>; migration-center has the
// global prefix 'migration-center'. Routes are derived from the controllers (see
// helpers/service-routes.ts). 404 means the path mapping is broken; 502/503/504 means the
// gateway could not reach the service, so the mapping was not exercised either.
describe('ADR-010 — gateway reaches one real route per service', () => {
  let token: string | null = null;

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD);
  });

  it.each(SERVICE_ROUTES.map((r) => [r.service, r.gatewayPath, r] as const))(
    '%s: GET %s without token is rejected by the gateway, not 404',
    async (_service, gatewayPath) => {
      const res = await http.get(`${GATEWAY}${gatewayPath}`);
      expect(ROUTE_NOT_REACHED).not.toContain(res.status);
      expect([401, 403]).toContain(res.status);
    },
  );

  it.each(SERVICE_ROUTES.map((r) => [r.service, r.gatewayPath, r] as const))(
    '%s: GET %s with an admin token reaches the controller',
    async (_service, gatewayPath, route) => {
      if (!token) {
        throw new Error(`No admin token from ${KC_URL} - run \`npm run keycloak:bootstrap\` or set E2E_ADMIN_USER/E2E_ADMIN_PASSWORD`);
      }
      const res = await authed(token).get(`${GATEWAY}${gatewayPath}`);
      const detail = `${route.service} ${route.upstreamPath} (${route.source}) -> HTTP ${res.status}`;
      expect({ detail, notFound: ROUTE_NOT_REACHED.includes(res.status) }).toEqual({ detail, notFound: false });
      expect({ detail, unreachable: UPSTREAM_UNREACHABLE.includes(res.status) }).toEqual({ detail, unreachable: false });
      expect({ detail, unauthorized: res.status === 401 }).toEqual({ detail, unauthorized: false });
    },
  );
});

describe('Auth — token issuance and validation', () => {
  it('obtains a valid token for admin user', async () => {
    const token = await getToken(ADMIN_USER, ADMIN_PASSWORD);
    expect(token).toBeTruthy();
  });

  it('rejects invalid credentials', async () => {
    const res = await http.post(
      `${KC_URL}/realms/${REALM}/protocol/openid-connect/token`,
      new URLSearchParams({ grant_type: 'password', client_id: CLIENT_ID, username: 'bad@user.com', password: 'wrong' }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    expect(res.status).toBe(401);
  });
});

describe('Discovery — authenticated CRUD', () => {
  let token: string;
  let assetId: string;

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('GET /discovery/assets returns array', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/discovery/assets`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
  });

  it('POST /discovery/scan creates a scan', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/discovery/scan`, {
      projectId: 'test-e2e-project', method: 'snmp', target: '192.168.1.0/24',
    });
    expect([200, 201, 202]).toContain(res.status);
  });
});

describe('Topology — snapshot lifecycle', () => {
  let token: string;
  let snapshotId: string;
  const projectId = 'e2e-topology-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /topology/snapshots creates snapshot', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/topology/snapshots`, {
      projectId, label: 'E2E snapshot', snapshotType: 'checkpoint', graphData: { nodes: 3 },
    });
    expect([200, 201]).toContain(res.status);
    if (res.data?.id) snapshotId = res.data.id;
  });

  it('GET /topology/snapshots/project/:id returns array', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/topology/snapshots/project/${projectId}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
  });

  it('DELETE /topology/snapshots/:id removes snapshot', async () => {
    if (!snapshotId) return;
    const res = await authed(token).delete(`${GATEWAY}/proxy/topology/snapshots/${snapshotId}`);
    expect([200, 204]).toContain(res.status);
  });
});

describe('VM Migration — job lifecycle', () => {
  let token: string;
  let jobId: string;
  const projectId = 'e2e-vm-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /vm-migration/jobs creates a job', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/vm-migration/jobs`, {
      projectId,
      sourceVm: { hostname: 'dc01.corp.local', hypervisor: 'vmware-esxi', cpuCount: 8, ramGb: 32, diskGb: 500, osType: 'Windows Server 2022' },
      targetSpec: { provider: 'aws', region: 'us-east-1', instanceType: 'm5.2xlarge' },
    });
    expect([200, 201]).toContain(res.status);
    if (res.data?.id) jobId = res.data.id;
  });

  it('GET /vm-migration/jobs?projectId returns array', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/vm-migration/jobs?projectId=${projectId}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
  });

  it('PATCH /vm-migration/jobs/:id/status updates status', async () => {
    if (!jobId) return;
    const res = await authed(token).patch(`${GATEWAY}/proxy/vm-migration/jobs/${jobId}/status`, { status: 'running' });
    expect([200, 204]).toContain(res.status);
  });

  it('GET /vm-migration/jobs/:id/storage-plan returns plan', async () => {
    if (!jobId) return;
    const res = await authed(token).get(`${GATEWAY}/proxy/vm-migration/jobs/${jobId}/storage-plan`);
    expect(res.status).toBe(200);
  });
});

describe('Cloud Migration — plan lifecycle', () => {
  let token: string;
  let planId: string;
  const projectId = 'e2e-cloud-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /cloud-migration/plans creates plan', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/cloud-migration/plans`, {
      projectId, cloudProvider: 'azure', migrationStrategy: 'replatform',
    });
    expect([200, 201]).toContain(res.status);
    if (res.data?.id) planId = res.data.id;
  });

  it('GET /cloud-migration/plans?projectId returns array', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/cloud-migration/plans?projectId=${projectId}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
  });

  it('GET /cloud-migration/plans/:id/cost-estimate returns estimate', async () => {
    if (!planId) return;
    const res = await authed(token).get(`${GATEWAY}/proxy/cloud-migration/plans/${planId}/cost-estimate`);
    expect([200, 202]).toContain(res.status);
  });
});

describe('AD Migration — job lifecycle', () => {
  let token: string;
  let jobId: string;
  const projectId = 'e2e-ad-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /ad-migration/jobs creates job', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/ad-migration/jobs`, {
      projectId, sourceOu: 'OU=Users,DC=corp,DC=local', targetDomain: 'newcorp.local',
    });
    expect([200, 201]).toContain(res.status);
    if (res.data?.id) jobId = res.data.id;
  });

  it('POST /ad-migration/jobs/:id/ldap-scan returns 202', async () => {
    if (!jobId) return;
    const res = await authed(token).post(`${GATEWAY}/proxy/ad-migration/jobs/${jobId}/ldap-scan`, {});
    expect([200, 201, 202]).toContain(res.status);
  });
});

describe('Troubleshoot — session lifecycle', () => {
  let token: string;
  let sessionId: string;
  const projectId = 'e2e-troubleshoot-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /troubleshoot/sessions creates session', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/troubleshoot/sessions`, {
      projectId, title: 'E2E test session', description: 'Testing via E2E suite',
    });
    expect([200, 201]).toContain(res.status);
    if (res.data?.id) sessionId = res.data.id;
  });

  it('POST /troubleshoot/sessions/:id/message gets AI response', async () => {
    if (!sessionId) return;
    const res = await authed(token).post(`${GATEWAY}/proxy/troubleshoot/sessions/${sessionId}/message`, {
      message: 'The DNS lookup is failing for internal hosts.',
    });
    expect(res.status).toBe(200);
    expect(res.data?.messages).toBeDefined();
  });

  it('PATCH /troubleshoot/sessions/:id/resolve marks resolved', async () => {
    if (!sessionId) return;
    const res = await authed(token).patch(`${GATEWAY}/proxy/troubleshoot/sessions/${sessionId}/resolve`, {
      resolution: 'Resolved by flushing DNS cache.',
    });
    expect(res.status).toBe(200);
    expect(res.data?.status).toBe('resolved');
  });
});

describe('Risk Analysis', () => {
  let token: string;
  const projectId = 'e2e-risk-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('POST /risk-analysis/:id/analyze triggers analysis', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/risk-analysis/${projectId}/analyze`, {});
    expect([200, 201, 202]).toContain(res.status);
  });
});

describe('Planning', () => {
  let token: string;
  const projectId = 'e2e-planning-proj';

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('GET /planning/:id/plans returns array', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/planning/${projectId}/plans`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
  });
});

describe('Error handling — 404 and bad input', () => {
  let token: string;

  beforeAll(async () => {
    token = await getToken(ADMIN_USER, ADMIN_PASSWORD) ?? '';
  });

  it('GET non-existent resource returns 404', async () => {
    const res = await authed(token).get(`${GATEWAY}/proxy/vm-migration/jobs/00000000-0000-0000-0000-000000000000`);
    expect([404, 400]).toContain(res.status);
  });

  it('POST with missing required fields returns 400', async () => {
    const res = await authed(token).post(`${GATEWAY}/proxy/vm-migration/jobs`, {});
    expect([400, 422]).toContain(res.status);
  });
});