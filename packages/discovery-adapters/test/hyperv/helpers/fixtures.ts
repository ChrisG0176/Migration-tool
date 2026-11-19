/**
 * Loads the SYNTHETIC Hyper-V discovery fixtures (test/hyperv/fixtures/*.json) and scripts a
 * FakeHyperVHost (source role → read-only guard active) to answer each discovery script by its
 * `# pwt-script-id`. Replace the fixtures with sanitised lab recordings in M1-08.
 */
import { createHash } from 'crypto';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import type { HyperVDiscoveryResultV1 } from '@pwt-ms/types';
import { HYPERV_DISCOVERY_SCRIPT_ORDER, HYPERV_SCRIPTS } from '../../../src/adapters/hyperv.adapter';
import { FakeHyperVHost } from '../../fakes';

export interface HyperVFixture {
  _fixture: string;
  scenario: string;
  host: { hostname: string; addresses: string[] };
  outputs: Record<string, unknown>;
  expected: Omit<HyperVDiscoveryResultV1, 'rawOutputSha256'>;
}

export const FIXTURE_DIR = join(__dirname, '..', 'fixtures');

export function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
}

export function loadFixture(name: string): HyperVFixture {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf-8')) as HyperVFixture;
}

/** What `ConvertTo-Json -Compress` prints for the recorded output. */
export function stdoutOf(fx: HyperVFixture, scriptId: string): string {
  if (!(scriptId in fx.outputs)) throw new Error(`fixture has no output for ${scriptId}`);
  return JSON.stringify(fx.outputs[scriptId]);
}

/** SHA-256 over the raw outputs in script order (independent recomputation for the assertions). */
export function expectedSha(fx: HyperVFixture): string {
  const h = createHash('sha256');
  for (const key of HYPERV_DISCOVERY_SCRIPT_ORDER) h.update(stdoutOf(fx, HYPERV_SCRIPTS[key].id), 'utf8');
  return h.digest('hex');
}

/** A read-only (source) FakeHyperVHost answering every discovery script from the fixture. */
export function fixtureHost(fx: HyperVFixture): FakeHyperVHost {
  const host = new FakeHyperVHost({ hostname: fx.host.hostname, addresses: fx.host.addresses, failOnUnmatched: true });
  for (const key of HYPERV_DISCOVERY_SCRIPT_ORDER) {
    const id = HYPERV_SCRIPTS[key].id;
    host.on(id, { stdout: stdoutOf(fx, id) });
  }
  return host;
}
