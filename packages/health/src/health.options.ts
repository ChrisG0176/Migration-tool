export interface HealthModuleOptions {
  /**
   * Whether the readiness probe should include a database ping.
   * Defaults to true - only services with no TypeORM connection at all
   * (currently: gateway) should pass `{ database: false }` via
   * `HealthModule.forRoot()`.
   */
  database?: boolean;
}

export const HEALTH_MODULE_OPTIONS = Symbol('HEALTH_MODULE_OPTIONS');
