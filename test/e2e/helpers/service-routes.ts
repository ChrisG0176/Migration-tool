/**
 * One real, existing GET route per in-scope service, addressed through the gateway (ADR-010).
 *
 * Convention: gateway path = `/proxy/<service>/<rest>`, forwarded upstream as `/<service>/<rest>`.
 * - hyperv-migration, standalone-migration and validation mount a single controller at the
 *   service name, so `<rest>` is the path relative to that controller.
 * - migration-center gets the global prefix `migration-center` (main.ts), so `<rest>` is
 *   `<controller>/<path>` for its three controllers.
 *
 * Each entry names the controller method it was derived from, so a renamed route is easy to trace.
 * Read-only GETs only; nothing here creates or changes data.
 */
export const E2E_PROJECT_ID = '00000000-0000-4000-8000-0000000000e2';

export interface ServiceRoute {
  service: string;
  /** Path below the gateway, starting with /proxy/<service>/. */
  gatewayPath: string;
  /** Path the upstream service receives. */
  upstreamPath: string;
  /** Source of truth in the code. */
  source: string;
}

const q = `migrationProjectId=${E2E_PROJECT_ID}`;

export const SERVICE_ROUTES: ServiceRoute[] = [
  {
    service: 'migration-center',
    gatewayPath: `/proxy/migration-center/hyperv-inventory/hosts?${q}`,
    upstreamPath: '/migration-center/hyperv-inventory/hosts',
    source: "apps/backend/migration-center/src/hyperv-inventory/hyperv-inventory.controller.ts @Controller('hyperv-inventory') @Get('hosts')",
  },
  {
    service: 'migration-center',
    gatewayPath: '/proxy/migration-center/migration-projects',
    upstreamPath: '/migration-center/migration-projects',
    source: "apps/backend/migration-center/src/migration-project/migration-project.controller.ts @Controller('migration-projects') @Get()",
  },
  {
    service: 'migration-center',
    gatewayPath: `/proxy/migration-center/standalone-inventory/summary?${q}`,
    upstreamPath: '/migration-center/standalone-inventory/summary',
    source: "apps/backend/migration-center/src/standalone-inventory/standalone-inventory.controller.ts @Controller('standalone-inventory') @Get('summary')",
  },
  {
    service: 'hyperv-migration',
    gatewayPath: `/proxy/hyperv-migration/plans?${q}`,
    upstreamPath: '/hyperv-migration/plans',
    source: "apps/backend/hyperv-migration/src/hyperv-migration/hyperv-migration.controller.ts @Controller('hyperv-migration') @Get('plans')",
  },
  {
    service: 'standalone-migration',
    gatewayPath: `/proxy/standalone-migration/plans?${q}`,
    upstreamPath: '/standalone-migration/plans',
    source: "apps/backend/standalone-migration/src/standalone-migration/standalone-migration.controller.ts @Controller('standalone-migration') @Get('plans')",
  },
  {
    service: 'validation',
    gatewayPath: `/proxy/validation/summary?${q}`,
    upstreamPath: '/validation/summary',
    source: "apps/backend/validation/src/validation/validation.controller.ts @Controller('validation') @Get('summary')",
  },
];

/** Statuses that mean the request never reached a matching controller. */
export const ROUTE_NOT_REACHED = [404];
/** Statuses that mean the gateway could not reach the upstream service at all. */
export const UPSTREAM_UNREACHABLE = [502, 503, 504];
