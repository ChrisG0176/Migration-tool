/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
  transform: {
    // Only TypeScript: packages' compiled dist/*.js must not be re-compiled by ts-jest.
    '^.+\\.ts$': ['ts-jest', {
      // Same strictness as tsconfig.base.json: with strict:false the service sources do not
      // type-check (discriminated unions) and decorator metadata differs from the real build.
      tsconfig: {
        module: 'CommonJS',
        moduleResolution: 'node',
        target: 'ES2020',
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
    }],
  },
  testEnvironment: 'node',
  testTimeout: 30000,
  maxWorkers: 1,
  globalSetup: '<rootDir>/test/integration/setup.ts',
  globalTeardown: '<rootDir>/test/integration/teardown.ts',
};
