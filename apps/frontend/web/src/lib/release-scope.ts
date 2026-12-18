/**
 * Initial release scope (ADR-008/009): the migration-center V2V/P2V
 * workflow is enabled by default. Other product areas can be exposed only
 * through an explicit build-time feature flag.
 */
export const DEFAULT_RELEASE_MODULES = ['dashboard', 'migrationCenter', 'settings'] as const;

export type ReleaseModule = (typeof DEFAULT_RELEASE_MODULES)[number] | string;

export function getEnabledReleaseModules(value = process.env.NEXT_PUBLIC_PWT_RELEASE_MODULES): Set<string> {
  const configured = value
    ?.split(',')
    .map((module) => module.trim())
    .filter(Boolean);

  return new Set(configured && configured.length > 0 ? configured : DEFAULT_RELEASE_MODULES);
}

export function isReleaseModuleEnabled(module: string, value?: string): boolean {
  return getEnabledReleaseModules(value).has(module);
}
