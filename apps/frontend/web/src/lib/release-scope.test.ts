import { describe, expect, it } from 'vitest';

import { DEFAULT_RELEASE_MODULES, getEnabledReleaseModules, isReleaseModuleEnabled } from './release-scope';

describe('release scope', () => {
  it('keeps only the initial migration release modules enabled by default', () => {
    expect([...getEnabledReleaseModules('')]).toEqual([...DEFAULT_RELEASE_MODULES]);
    expect(isReleaseModuleEnabled('migrationCenter', '')).toBe(true);
    expect(isReleaseModuleEnabled('cloudMigration', '')).toBe(false);
  });

  it('supports an explicit comma-separated opt-in list', () => {
    expect([...getEnabledReleaseModules('migrationCenter, cloudMigration, migrationCenter')]).toEqual([
      'migrationCenter',
      'cloudMigration',
    ]);
    expect(isReleaseModuleEnabled('cloudMigration', 'migrationCenter,cloudMigration')).toBe(true);
    expect(isReleaseModuleEnabled('dns', 'migrationCenter,cloudMigration')).toBe(false);
  });

  it('ignores whitespace and empty entries', () => {
    expect([...getEnabledReleaseModules(' , migrationCenter,  , settings ') ]).toEqual(['migrationCenter', 'settings']);
  });
});
