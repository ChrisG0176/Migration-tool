/**
 * E2E smoke test — health and metrics endpoints across all 20 services.
 * Requires all services to be running (docker-compose up or local).
 * Run with: jest --config jest.e2e.config.js
 */
import axios from 'axios';

// Only gateway has no database (verified: no TypeORM connection anywhere
// in apps/backend/gateway) - every other service's /readiness includes a
// database ping alongside redis (see packages/health/src/health.controller.ts).
const SERVICES = [
  { name: 'gateway', port: 3100 },
  { name: 'discovery', port: 3101 },
  { name: 'topology', port: 3102 },
  { name: 'migration', port: 3103 },
  { name: 'dns', port: 3104 },
  { name: 'ad-migration', port: 3105 },
  { name: 'vm-migration', port: 3106 },
  { name: 'cloud-migration', port: 3107 },
  { name: 'install-wizard', port: 3108 },
  { name: 'ai-runbook', port: 3109 },
  { name: 'troubleshoot', port: 3110 },
  { name: 'reports', port: 3111 },
  { name: 'auth', port: 3112 },
  { name: 'hyperv-migration', port: 3113 },
  { name: 'standalone-migration', port: 3114 },
  { name: 'validation', port: 3115 },
  { name: 'risk-analysis', port: 3116 },
  { name: 'dependency', port: 3117 },
  { name: 'planning', port: 3118 },
  { name: 'migration-center', port: 3119 },
];

const BASE = process.env.SERVICE_HOST || 'localhost';
const http = axios.create({ timeout: 5000, validateStatus: () => true });

describe.each(SERVICES)('$name (port $port)', ({ name, port }) => {
  const base = `http://${BASE}:${port}`;

  it('GET /health returns 200 with status=ok', async () => {
    const res = await http.get(`${base}/health`);
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');
  });

  // Post-deployment verification: /health only checks memory/disk
  // (liveness) - it will report ok even if the service can't reach its
  // database or Redis. /readiness is what actually confirms a freshly
  // deployed instance can serve real traffic.
  it('GET /readiness returns 200 with status=ok', async () => {
    const res = await http.get(`${base}/readiness`);
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');
  });

  it('GET /metrics returns 200 with Prometheus text', async () => {
    const res = await http.get(`${base}/metrics`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.data).toMatch(/# HELP/);
  });
});
