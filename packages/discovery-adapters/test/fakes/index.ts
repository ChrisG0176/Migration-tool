/**
 * Test fakes for the WinRM and SSH transport boundary (ADR-009 §5, backlog M0-08).
 *
 *   import { FakeHyperVHost, installFakeWinRmClients } from '<path>/test/fakes';
 *
 * Unit tests must use these instead of real hosts; the Jest guard in
 * test/setup/no-real-hosts.ts fails any test that opens a non-loopback connection.
 */
export * from './command-guard';
export * from './fake-host-base';
export * from './fake-winrm';
export * from './fake-ssh';
export * from './fake-shell';
export * from './fake-physical';
